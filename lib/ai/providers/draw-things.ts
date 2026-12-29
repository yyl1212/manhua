import { imageSizes as sizes } from '../../layout'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import sharp from 'sharp'
import { MAX_BYTES, readImage } from '../../images'
import {
  defaultImageModel,
  imageModels,
  resolveModelConfig,
  type ImageModelId,
  type ResolvedModelConfig,
} from '../models'
import { AiFailure, type ImageInput, type Ratio } from '../types'

const root = resolve('.local/draw-things')
const binary = join(root, 'bin/draw-things-cli')
const sandbox = '/usr/bin/sandbox-exec'
const cliFingerprint = '6e29cdde08ccd07d29b429caf09d5178a5b3d4db30253a680c74ba95f76cc2b3'
// 已实际离线验收的 v26.1128.0 和各模型依赖。运行期间只在文件变化时重新读全量内容。
const modelFingerprints: Partial<Record<ImageModelId, Record<string, string>>> = {
  flux4b: {
    'flux_2_klein_4b_q6p.ckpt': 'ba42005a6d4e6c48430787db98ae8913aced4654682b59d0d0f1d9ccf820fe30',
    'flux_2_vae_f16.ckpt': '48369d4b1495aec3df0579591f4bf9c199a73cc288130df2359c4a173c5ae864',
    'qwen_3_4b_q8p.ckpt': '29b6bc6a9d09d062c68040efbe9c48f3d41883b3eff67c78e1090870bd54efbc',
    'qwen_3_4b_q8p.ckpt-tensordata': '8786ca3526c135aa2334eeb1ce20259bb0b6cd611f84de1b437b0bc3125bee39',
  },
}
const verified = new Map<string, string>()
const unavailable = (id: ImageModelId = defaultImageModel) =>
  new AiFailure(
    'DRAW_OFFLINE',
    `请先在本机准备并验证 Draw Things CLI 和 ${imageModels[id].label} 模型`,
    422,
  )
const invalid = () => new AiFailure('DRAW_INVALID', '输出图片无效，请调整画面描述后重新生成', 422)
const aborted = () => new AiFailure('DRAW_ABORTED', '本机作画已取消或超时', 422)

function modelsDirFor(modelId: ImageModelId) {
  if (modelId === 'flux4b') return join(root, 'models')
  return process.env.DRAW_THINGS_MODELS_DIR ? resolve(process.env.DRAW_THINGS_MODELS_DIR) : join(root, 'models')
}

async function verifyFile(path: string, expected: string | undefined, signal?: AbortSignal) {
  const info = await lstat(path)
  if (!info.isFile() || (await realpath(path)) !== path) throw new Error('invalid file')
  if (!expected) return
  const stamp = [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('-')
  if (verified.get(path) === stamp) return
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw new Error('hash mismatch')
  verified.set(path, stamp)
}

export async function inspectModel(
  modelId: ImageModelId,
  signal?: AbortSignal,
  loraFile?: string,
) {
  if (process.platform !== 'darwin') throw unavailable(modelId)
  try {
    await access(sandbox, constants.X_OK)
    await access(binary, constants.X_OK)
    await verifyFile(binary, cliFingerprint, signal)
    const dir = modelsDirFor(modelId)
    const pinned = modelFingerprints[modelId]
    if (pinned) {
      for (const [file, expected] of Object.entries(pinned)) {
        await verifyFile(join(dir, file), expected, signal)
      }
    } else {
      await verifyFile(join(dir, imageModels[modelId].file), undefined, signal)
    }
    if (loraFile) {
      await verifyFile(join(dir, loraFile), undefined, signal)
    }
  } catch {
    throw signal?.aborted ? aborted() : unavailable(modelId)
  }
}

export async function inspectDrawing(signal?: AbortSignal) {
  return inspectModel(defaultImageModel, signal)
}

export function buildConfigOverride(resolved: ResolvedModelConfig) {
  const { steps, cfg, shift, sampler, resolutionDependentShift, lora } = resolved
  if (shift === null && sampler === null && !resolutionDependentShift && !lora) return null
  return {
    ...(sampler !== null ? { sampler } : {}),
    steps,
    guidanceScale: cfg,
    ...(shift !== null ? { shift } : {}),
    ...(resolutionDependentShift ? { resolutionDependentShift: true } : {}),
    loras: lora ? [{ file: lora.file, weight: lora.weight, mode: lora.mode }] : [],
  }
}

function resolveInputModel(input: ImageInput) {
  return resolveModelConfig(input.modelConfig, (msg) => {
    throw new AiFailure('DRAW_INPUT', msg, 422)
  })
}

export function drawArgs(input: ImageInput) {
  const { seed, references, ratio, prompt, fingerprints } = input
  if (
    !Object.hasOwn(sizes, ratio) ||
    !Number.isSafeInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !Array.isArray(references) ||
    references.length > 2 ||
    (input.sceneAnchor !== undefined &&
      (!references.length ||
        !fingerprints ||
        !input.sceneAnchor ||
        !/^[a-f0-9]{64}$/.test(input.sceneAnchor.fingerprint))) ||
    (input.castSheet !== undefined && (input.castSheet !== true || references.length !== 2)) ||
    !prompt.trim() ||
    prompt.length > 6000 ||
    (fingerprints !== undefined &&
      (!Array.isArray(fingerprints) ||
        fingerprints.length !== references.length ||
        fingerprints.some((value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)))) ||
    prompt.includes('\0') ||
    !prompt.isWellFormed()
  ) {
    throw new AiFailure('DRAW_INPUT', '请检查画幅、提示词长度和参考图数量', 422)
  }
  const resolved = resolveInputModel(input)
  const override = buildConfigOverride(resolved)
  const [width, height] = sizes[ratio]
  return [
    '-p',
    '(version 1) (allow default) (deny network*)',
    binary,
    'generate',
    '--local',
    '--offline',
    '--no-download-missing',
    '--disable-preview',
    '--models-dir',
    modelsDirFor(resolved.entry.id),
    '--model',
    resolved.entry.file,
    '--width',
    String(width),
    '--height',
    String(height),
    ...(override ? ['--config-file', 'config.json'] : []),
    '--steps',
    String(resolved.steps),
    '--cfg',
    String(resolved.cfg),
    '--seed',
    String(seed),
    '--prompt-file',
    '-',
    '--output',
    'out.png',
    ...(input.castSheet || input.sceneAnchor ? references.slice(0, 1) : references).flatMap((_, i) => [
      '--image',
      'ref' + i + '.png',
    ]),
  ]
}

async function referenceCopy(
  bytes: Buffer,
  width: number,
  height: number,
  background: string,
  expected?: string,
) {
  if (expected !== undefined && createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw new AiFailure('STALE', '参考图已变化，请重新确认后生成', 409)
  }
  try {
    if (!bytes.length || bytes.length > MAX_BYTES) throw invalid()
    const image = sharp(bytes, { limitInputPixels: 40_000_000 })
    const meta = await image.metadata()
    if (!['jpeg', 'png', 'webp'].includes(meta.format) || (meta.pages ?? 1) !== 1) throw invalid()
    return await image
      .rotate()
      .flatten({ background: '#fff' })
      .resize(width, height, { fit: 'contain', background })
      .png()
      .toBuffer()
  } catch {
    throw new AiFailure('DRAW_REFERENCE', '请重新选择有效的本地参考图', 422)
  }
}

export function prepareReference(bytes: Buffer, ratio: Ratio, expected?: string) {
  // 与输出使用不同的宽高比，避免第一张参考图被当作图生图底图。
  return referenceCopy(bytes, 704, ratio === '1:1' ? 768 : 704, '#eeeae3', expected)
}

// 仅为同框的两张角色定稿制作左右对照。两份原图仍单独校验，动作参考不参与拼接。
export async function prepareCastSheet(images: Buffer[], ratio: Ratio, fingerprints?: string[]) {
  if (images.length !== 2 || (fingerprints && fingerprints.length !== 2)) throw invalid()
  const layers = []
  for (const [i, bytes] of images.entries()) {
    const input = await referenceCopy(bytes, 512, 512, '#fff', fingerprints?.[i])
    layers.push({ input, top: 0, left: i * 512 })
  }
  const sheet = await sharp({ create: { width: 1024, height: 512, channels: 3, background: '#fff' } })
    .composite(layers)
    .png()
    .toBuffer()
  return prepareReference(sheet, ratio)
}

export async function readCandidate(file: string, ratio: Ratio) {
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > MAX_BYTES) throw invalid()
    const [width, height] = sizes[ratio]
    const png = sharp(await readFile(file), { limitInputPixels: 40_000_000 })
    const meta = await png.metadata()
    if (meta.format !== 'png' || (meta.pages ?? 1) !== 1 || meta.width !== width || meta.height !== height) {
      throw invalid()
    }
    const jpeg = await png.flatten({ background: '#fff' }).jpeg({ quality: 94 }).toBuffer()
    if (jpeg.length > MAX_BYTES) throw invalid()
    return jpeg
  } catch {
    throw invalid()
  }
}

type DrawingProcess = ChildProcess & { stdin: Writable; stdout: Readable }

export function waitForDrawing(child: DrawingProcess, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let output = ''
    let failed = false
    let kill: NodeJS.Timeout | undefined
    let deadline: NodeJS.Timeout | undefined
    function stop() {
      // 必须等 close 再允许下一个任务运行。发出终止信号不代表已经退出。
      kill = setTimeout(() => child.kill('SIGKILL'), 3000)
      deadline = setTimeout(
        () => reject(new AiFailure('STOP_UNCERTAIN', '请确认本机绘图进程已停止后重启工作进程', 422)),
        8000,
      )
      child.kill('SIGTERM')
    }
    child.stdout.on('data', (chunk) => {
      if (output.length < 4096) output += chunk.toString().slice(0, 4096)
    })
    child.on('error', () => {
      failed = true
    })
    child.stdin.on('error', () => {
      failed = true
    })
    child.once('close', (code) => {
      clearTimeout(kill)
      clearTimeout(deadline)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(aborted())
      if (failed || code !== 0 || !/^Backend: local\s*$/m.test(output)) {
        reject(new AiFailure('DRAW_FAILED', 'Draw Things 本机作画失败，请检查离线模型与可用空间', 422))
      } else resolve()
    })
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
}

export async function prepareDrawingReferences(input: ImageInput, signal: AbortSignal, repair?: Buffer) {
  async function load(url: string) {
    signal.throwIfAborted()
    return readImage(url).catch(() => {
      throw new AiFailure('DRAW_REFERENCE', '参考图无法读取，请重新选择', 422)
    })
  }
  // 续拍时只交付一张现场图。定稿仍需验证，供后续复核使用。
  const refs: Buffer[] = []
  for (const [i, url] of input.references.entries()) {
    const bytes = await load(url)
    if (
      (input.sceneAnchor || repair) &&
      createHash('sha256').update(bytes).digest('hex') !== input.fingerprints?.[i]
    )
      throw new AiFailure('STALE', '角色定稿已变化，请重新生成', 409)
    refs.push(bytes)
  }
  if (input.sceneAnchor) {
    const { url, fingerprint } = input.sceneAnchor
    const photo = await load(url)
    if (!repair) return [await prepareReference(photo, input.ratio, fingerprint)]
    if (createHash('sha256').update(photo).digest('hex') !== fingerprint)
      throw new AiFailure('STALE', '现场照片已变化，请重新生成', 409)
  }
  if (repair) {
    if (!input.castSheet && !input.sceneAnchor && refs.length !== 1) throw invalid()
    return [await prepareReference(repair, input.ratio)]
  }
  return input.castSheet
    ? [await prepareCastSheet(refs, input.ratio, input.fingerprints)]
    : Promise.all(refs.map((bytes, i) => prepareReference(bytes, input.ratio, input.fingerprints?.[i])))
}

export async function generateImage(
  input: ImageInput,
  signal: AbortSignal,
  repair?: Buffer,
): Promise<Buffer> {
  const resolved = resolveInputModel(input)
  const limit = AbortSignal.any([signal, AbortSignal.timeout(resolved.entry.timeoutMs)])
  if (limit.aborted) throw aborted()
  const args = drawArgs(input)
  const override = buildConfigOverride(resolved)
  const base = resolve(process.env.STUDIO_DATA_DIR || '.local', 'ai', 'tmp')
  let dir: string | undefined
  try {
    await inspectModel(resolved.entry.id, limit, resolved.lora?.file)
    await mkdir(base, { recursive: true, mode: 0o700 })
    dir = await mkdtemp(join(base, 'draw-'))
    if (override) {
      await writeFile(join(dir, 'config.json'), JSON.stringify(override), { flag: 'wx', mode: 0o400 })
    }
    const prepared = await prepareDrawingReferences(input, limit, repair)
    for (const [i, copy] of prepared.entries()) {
      await writeFile(join(dir, 'ref' + i + '.png'), copy, { flag: 'wx', mode: 0o400 })
    }
    limit.throwIfAborted()
    const child = spawn(sandbox, args, {
      cwd: dir,
      env: { NODE_ENV: 'production', PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir + '/' },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const closed = waitForDrawing(child, limit)
    child.stdin.end(input.prompt + '\n')
    await closed
    const candidate = await readCandidate(join(dir, 'out.png'), input.ratio)
    limit.throwIfAborted()
    return candidate
  } catch (error) {
    if (error instanceof AiFailure) throw error
    if (limit.aborted) throw aborted()
    throw new AiFailure('DRAW_FAILED', '作画未完成，请检查本机模型和存储空间', 422)
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => console.warn('作画临时文件待清理'))
  }
}
