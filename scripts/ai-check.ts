/**
 * 仅供离线验收。每次只跑一个镜头，不读取登录态或访问应用数据库。
 * 首次准备与命令示例见 docs/Draw Things本地验证.md。
 */
import { spawnSync } from 'node:child_process'
import { access, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { MAX_BYTES } from '../lib/images'
import cases from '../docs/借一颗星.生图验收.json'

const shots: Record<string, (typeof cases)['1']> = cases

async function run() {
  const [scene, ...references] = process.argv.slice(2)
  if (!Object.hasOwn(shots, scene) || references.length !== shots[scene].refs) {
    throw Error('用法：node --import tsx scripts/ai-check.ts 镜头 [参考图...]，参见验收文档')
  }
  if (process.platform !== 'darwin') throw Error('本测试要求 macOS 的断网沙盒')
  const { width, height, seed, prompt } = shots[scene]
  const root = resolve('.local/draw-things')
  const binary = join(root, 'bin/draw-things-cli')
  const models = join(root, 'models')
  const model = 'flux_2_klein_4b_q6p.ckpt'
  for (const file of [
    binary,
    ...[model, 'qwen_3_4b_q8p.ckpt', 'flux_2_vae_f16.ckpt'].map((f) => join(models, f)),
  ]) {
    await access(file).catch(() => {
      throw Error('缺少本地运行文件，请先按验证说明准备模型。')
    })
  }
  process.umask(0o077)
  await mkdir(join(root, 'checks'), { recursive: true })
  const dir = await mkdtemp(join(root, 'checks', scene + '-'))
  const scratch = join(dir, 'tmp')
  try {
    await mkdir(scratch)
    const args = [
      '-p',
      '(version 1) (allow default) (deny network*)',
      binary,
      'generate',
      '--local',
      '--offline',
      '--no-download-missing',
      '--disable-preview',
      '--models-dir',
      models,
      '--model',
      model,
      '--width',
      String(width),
      '--height',
      String(height),
      '--steps',
      '4',
      '--cfg',
      '1',
      '--seed',
      String(seed),
      '--prompt-file',
      '-',
      '--output',
      'out.png',
    ]
    for (const [index, source] of references.entries()) {
      const info = await lstat(source).catch(() => {
        throw Error('无法打开参考图')
      })
      if (!info.isFile() || !info.size) throw Error('参考图必须是非空普通文件')
      if (info.size > MAX_BYTES) throw Error('参考图过大')
      const bytes = await readFile(source).catch(() => {
        throw Error('无法读取参考图')
      })
      const input = sharp(bytes, { limitInputPixels: 40_000_000 })
      const meta = await input.metadata()
      if (!['png', 'jpeg', 'webp'].includes(meta.format) || (meta.pages ?? 1) !== 1)
        throw Error('参考图格式不支持')
      const path = 'ref' + index + '.png'
      await input.rotate().png().toFile(join(scratch, path))
      args.push('--image', path)
    }
    const start = performance.now()
    const result = spawnSync('/usr/bin/sandbox-exec', args, {
      cwd: scratch,
      input: prompt + '\n',
      encoding: 'utf8',
      timeout: 360_000,
      killSignal: 'SIGKILL',
      env: { NODE_ENV: 'test', PATH: '/usr/bin:/bin', HOME: scratch, TMPDIR: scratch + '/' },
      maxBuffer: 1024 * 1024,
    })
    const wallSeconds = Number(((performance.now() - start) / 1000).toFixed(2))
    if (result.error || result.status !== 0)
      throw Error('离线运行失败 ' + (result.error?.message ?? result.signal ?? result.status))
    if (!/Backend: local/.test(result.stdout)) throw Error('未确认本地推理')
    const raw = join(scratch, 'out.png')
    const output = await lstat(raw)
    if (!output.isFile() || !output.size || output.size > MAX_BYTES) throw Error('输出文件无效或过大')
    const png = sharp(await readFile(raw), { limitInputPixels: 40_000_000 })
    const meta = await png.metadata()
    if (meta.format !== 'png' || (meta.pages ?? 1) !== 1 || meta.width !== width || meta.height !== height)
      throw Error('输出格式或尺寸错误')
    // 供人工复查和下一轮参考，移除原始元数据。
    const file = await png.png().toFile(join(dir, 'result.png'))
    const report = {
      model,
      scene,
      width,
      height,
      seed,
      references: references.length,
      wallSeconds,
      bytes: file.size,
      engineSeconds: Number(result.stdout.match(/Total generation time .*?: ([\d.]+) s/)?.[1]) || null,
    }
    await writeFile(join(dir, 'metrics.json'), JSON.stringify(report, null, 2) + '\n')
    await rm(scratch, { recursive: true, force: true })
    console.log(JSON.stringify({ dir, ...report }))
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
