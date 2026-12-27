import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { generateImage } from '../lib/ai/providers/draw-things'
import type { AiJob, AiStatus, AiUpdate, JobKind, ProposalPanel } from '../lib/ai/types'

const title = '风里的信'
const story =
  '晴天的草地上，栗子望见一架白纸飞机飞来。栗子追着纸飞机在草地上奔跑。纸飞机落在栗子的鼻尖。栗子仰头把纸飞机吹回蓝天。'
const name = '栗子'
const appearance =
  '四足行走的橘红色幼狐，三角尖耳，白色口鼻和胸毛，系一条青绿色三角领巾，一条白色尾尖的蓬松大尾巴，黑色小爪子。'
const style =
  '阳光下的夏日草甸，白色小雏菊点缀在青绿的草丛中，蓝天白云。手绘儿童绘本漫画，细腻的水彩笔触和深褐色墨线。'
// 用实测中复核过的四格脚本做回归。另存模型原始提案，避免将人工选定的台词与镜头误当自动出稿。
const script = [
  {
    action: '晴天的草地上，四脚小狐狸栗子坐在左下方，好奇地抬头望向右上方飞来的一架白纸飞机。',
    dialogue: '咦，谁的信？',
    shot: '远景，平视略仰，夏日草甸全景，蓝天白云，白色雏菊点缀',
    continuity: '栗子系青绿色三角领巾、白色尾尖大尾巴；白纸飞机首次出现，悬于高空',
  },
  {
    action: '栗子向右飞奔，四只爪子腾空，青绿色领巾向后飘，一架白纸飞机贴着草地飞在前方。',
    dialogue: '等等我！',
    shot: '侧面中景，跟拍视角，草甸横向展开，焦点在栗子和纸飞机',
    continuity: '领巾向后飘起，纸飞机高度下降，脚下雏菊被踏倒，草甸光线不变',
  },
  {
    action: '只有一只栗子，仰头向右看，一架白纸飞机的尖端正触碰它的黑鼻头。',
    dialogue: '哎呀！',
    shot: '特写，纯侧面，脸占画面左半边，背景是浅蓝的天空',
    continuity: '一只幼狐，一架纸飞机，青绿色领巾。',
  },
  {
    action:
      '远景，栗子在左下方的山坡上仰头吹气，蓝色的天空占据四分之三画面，远处右上方高空一架白纸飞机渐渐远去。',
    dialogue: '替我捎个好吧！',
    shot: '中景，低角度仰拍，栗子在画面下部，蓝天占画面上方',
    continuity: '纸飞机脱鼻升空；栗子领巾飘动，四爪仍站在草地上，场景不变',
  },
]

async function check() {
  const baseURL = process.env.APP_ORIGIN!
  const password = process.env.STUDIO_TEST_PASSWORD!
  assert.ok(
    password && new URL(baseURL).hostname === '127.0.0.1' && process.env.STUDIO_AI === 'local',
    '请使用隔离测试入口',
  )
  const out = '.local/checks/four/'
  await mkdir(out, { recursive: true, mode: 0o700 })
  const browser = await chromium.launch()
  const desktop = { width: 1440, height: 960 }
  const mobile = { width: 390, height: 844 }
  const context = await browser.newContext({ baseURL, viewport: desktop })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('dialog', (d) => void d.accept())
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue()
    errors.push('非本站请求')
    return route.abort()
  })
  page.setDefaultTimeout(12000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '本地 AI 创作' })
  const inside = (name: string | RegExp) =>
    dialog.getByRole('button', { name, exact: typeof name === 'string' })
  const snap = (name: string) => page.screenshot({ path: out + name + '.png' })
  const timings: { kind: JobKind; seconds: number }[] = []
  async function get(path: string) {
    assert.match(path, /^\/(api|media)\//)
    const response = await context.request.get(path, { maxRedirects: 0 })
    assert.equal(response.status(), 200)
    return response
  }
  async function generate(kind: JobKind, label: RegExp) {
    const start = Date.now()
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/ai/jobs')),
      inside(label).click(),
    ])
    assert.equal(response.status(), 202)
    const accepted: AiJob = await response.json()
    assert.equal(accepted.kind, kind)
    while (Date.now() - start < 130000) {
      const job: AiJob = await (await get('/api/ai/jobs/' + accepted.id)).json()
      if (job.status === 'ready') {
        const seconds = (Date.now() - start) / 1000
        timings.push({ kind, seconds })
        console.log(kind, '完成', seconds, '秒')
        return job
      }
      assert.ok(['queued', 'running'].includes(job.status), job.error ?? job.status)
      await pause(600)
    }
    throw Error('超出单个模型任务的测试时间')
  }
  async function accept(job: AiJob) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/ai/results/' + job.resultId + '/apply')),
      inside(job.kind === 'storyboard' ? '采纳分镜' : '采用这张').click(),
    ])
    assert.equal(response.status(), 200)
    if (job.kind !== 'character') await dialog.waitFor({ state: 'hidden' })
    return (await response.json()) as AiUpdate
  }
  async function keep(job: AiJob, file: string) {
    assert.ok(Number.isInteger(job.seed))
    const bytes = await (await get('/api/ai/results/' + job.resultId + '/image')).body()
    const { width, height, format } = await sharp(bytes).metadata()
    assert.deepEqual([width, height, format], [1024, 1024, 'jpeg'])
    await writeFile(out + file, bytes)
    return { file, width, height, seed: job.seed, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  try {
    await page.goto('/login')
    await page.getByLabel('管理员账号').fill('admin')
    await page.locator('input[name=password]').fill(password)
    await button('登录工作台').click()
    await page.waitForURL('**/studio')
    let status: AiStatus | undefined
    for (let i = 0; i < 40; i++) {
      status = await (await get('/api/ai/status')).json()
      if (status?.online) break
      await pause(500)
    }
    assert.ok(status?.enabled && status.online, '本机 AI 未就绪')
    assert.equal(status.storyboard, null)
    assert.equal(status.image, null)
    await button('新建作品').first().click()
    await page.getByLabel('作品名称').fill(title)
    await page.getByLabel('故事内容').fill(story)
    await button('开始创作').click()
    await page.waitForURL('**/studio/episodes/*')
    const id = new URL(page.url()).pathname.split('/').at(-1)

    await button('角色与画风').click()
    await dialog.getByLabel('画风与共用道具').fill(style)
    await inside('添加角色').click()
    await dialog.getByLabel('角色名').fill(name)
    await dialog.getByLabel('外观与特征').fill(appearance)
    // 用已复核的原创定稿配方复现侧面参考，避免把随机生成的错误造型当成基准。
    const start = Date.now()
    const seed = 101444
    const portrait = await generateImage(
      {
        ratio: '1:1',
        references: [],
        seed,
        prompt:
          'Children’s watercolor book illustration of a single tiny orange fox cub with a turquoise neckerchief, walking on four legs, side view facing right, black paws, big triangular ears, a long fluffy tail with white tip trailing behind. Cream background. An appealing character, dynamic silhouette in soft golden sunlight. Richly detailed gouache brush strokes with lively dark sepia ink lines, white muzzle, small friendly black eyes.',
      },
      AbortSignal.timeout(90000),
    )
    timings.push({ kind: 'character', seconds: (Date.now() - start) / 1000 })
    console.log('角色定稿完成', timings[0].seconds, '秒')
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name: 'reference.jpg', mimeType: 'image/jpeg', buffer: portrait })
    await dialog.getByAltText('参考图', { exact: true }).waitFor()
    const [saved] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/ai-settings')),
      inside('保存设定').click(),
    ])
    assert.equal(saved.status(), 200)
    const actor = ((await saved.json()) as AiUpdate).settings.characters[0]
    assert.ok(actor.image)
    const source = await (await get(actor.image)).body()
    await writeFile(out + 'character.jpg', source)
    const reference = {
      file: 'character.jpg',
      seed,
      sha256: createHash('sha256').update(source).digest('hex'),
    }
    await inside('AI 分镜').click()
    await dialog.getByLabel('目标格数').selectOption('4')
    await inside('四格页漫').click()
    await dialog.getByLabel('每格出场的主角').selectOption({ label: name })
    const firstRatio = dialog.getByLabel('第 1 格画幅')
    await firstRatio.selectOption('3:4')
    assert.equal(await firstRatio.inputValue(), '3:4')
    await firstRatio.selectOption('1:1')
    await inside('四格页漫').scrollIntoViewIfNeeded()
    await snap('layout')
    await page.setViewportSize(mobile)
    await inside('四格页漫').scrollIntoViewIfNeeded()
    await snap('layout-mobile')
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
    await page.setViewportSize(desktop)
    const board = await generate('storyboard', /生成分镜/)
    assert.ok(board.proposal)
    const proposed = board.proposal.panels
    assert.equal(proposed.length, 4)
    await inside('整份替换').click()
    for (const [index, { action, dialogue, shot, continuity }] of script.entries()) {
      const p: ProposalPanel = proposed[index]
      assert.deepEqual(p.characterRefs, [actor.id])
      assert.equal(p.frame?.layout, 'grid')
      assert.equal(p.frame?.start, index === 0)
      assert.equal(p.ratio, '1:1')
      assert.equal(await dialog.getByLabel('提案 ' + (index + 1) + ' 画幅').inputValue(), p.ratio)
      await dialog.getByLabel('提案 ' + (index + 1) + ' 画面').fill(action)
      await dialog.getByLabel('提案 ' + (index + 1) + ' 对白').fill(dialogue)
      await dialog.getByLabel('提案 ' + (index + 1) + ' 镜头').fill(shot)
      await dialog.getByLabel('提案 ' + (index + 1) + ' 连续性').fill(continuity)
    }
    await inside('采纳分镜').scrollIntoViewIfNeeded()
    await snap('review')
    const draft = await accept(board)
    assert.equal(draft.chapter.panels.length, 4)
    const images = []
    for (const [index, panel] of draft.chapter.panels.entries()) {
      assert.equal(panel.frame?.layout, 'grid')
      assert.equal(panel.frame?.ratio, '1:1')
      if (index) await button('下一格').click()
      assert.equal(await page.getByLabel('画面描述', { exact: true }).inputValue(), script[index].action)
      await button('AI 生图').click()
      assert.equal(await inside('沿用角色种子').getAttribute('aria-pressed'), 'true')
      assert.equal(await inside('1:1').getAttribute('aria-pressed'), 'true')
      const job = await generate('panel', /生成本格/)
      assert.equal(job.target, panel.id)
      const recorded = await keep(job, 'panel-' + (index + 1) + '.jpg')
      const update = await accept(job)
      const spec = update.settings.specs.find((s) => s.panelId === panel.id)
      assert.deepEqual(spec?.characterRefs, [actor.id])
      assert.equal(spec?.shot, script[index].shot)
      assert.equal(spec?.continuity, script[index].continuity)
      assert.equal(update.settings.characters[0].image, actor.image)
      assert.ok(update.chapter.panels[index].image)
      images.push({
        ...recorded,
        action: panel.description,
        dialogue: panel.dialogue,
        shot: spec?.shot,
        continuity: spec?.continuity,
      })
    }
    assert.equal(new Set(images.map((i) => i.seed)).size, 1, '四格必须沿用同一角色种子')
    assert.equal(
      new Set([reference, ...images].map((i) => i.sha256)).size,
      5,
      '参考图与连续四格必须为五张不同的图',
    )
    const proposal = proposed.map(({ action, dialogue, shot, continuity, frame }) => ({
      action,
      dialogue: dialogue.map((d) => d.text),
      shot,
      continuity,
      frame,
    }))
    await writeFile(
      out + 'record.json',
      JSON.stringify(
        { title, story, style, name, appearance, reference, proposal, images, timings },
        null,
        2,
      ),
    )
    await page.reload()
    await button('AI 分镜').click()
    assert.equal(await inside('四格页漫').getAttribute('aria-pressed'), 'true')
    assert.equal(await dialog.getByLabel('目标格数').inputValue(), '4')
    await inside('关闭本地 AI').click()
    await button('预览').click()
    const preview = page.getByRole('dialog')
    await preview.locator('img').nth(3).waitFor()
    await preview
      .locator('img')
      .evaluateAll(async (els) => Promise.all(els.map((el) => (el as HTMLImageElement).decode())))
    await snap('preview')
    await page.setViewportSize(mobile)
    await snap('preview-mobile')
    const positions = await preview
      .locator('img')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
    assert.equal(positions.length, 4)
    const [a, b, c, d] = positions
    assert.ok(a.width > 0 && a.height > 0 && a.top === b.top && c.top === d.top)
    assert.ok(a.right <= b.left && c.right <= d.left && a.bottom <= c.top && b.bottom <= d.top)
    assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await button('关闭预览').click()
    await page.setViewportSize(desktop)
    await button('上架书架').click()
    await button('确认上架').click()
    await page.getByText('阅读书架版').waitFor()
    const zip = await (await get('/api/chapters/' + id + '/export')).body()
    const files = unzipSync(zip)
    assert.deepEqual(
      Object.keys(files).filter((k) => /^\d+\.jpg$/.test(k)),
      ['001.jpg'],
    )
    assert.equal(JSON.parse(Buffer.from(files['manifest.json']).toString()).pages.length, 1)
    await writeFile(out + 'comic.zip', zip)
    await writeFile(out + 'page.jpg', files['001.jpg'])
    await page.goto('/read/' + id)
    const live = page.locator('img[src^="/media/"]')
    await live.waitFor()
    const src = await live.getAttribute('src')
    assert.ok(src?.endsWith('/1'))
    assert.deepEqual(await (await get(src!)).body(), Buffer.from(files['001.jpg']))
    assert.equal((await context.request.get(src!.slice(0, -1) + '2')).status(), 404)
    await page.setViewportSize(mobile)
    await snap('read-mobile')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    console.log(
      '同一角色连续四格测试通过，已保存独立原图、分镜、书架成品与素材包。角色外观和动作请看图复核。',
    )
  } catch (e) {
    if (new URL(page.url()).pathname !== '/login') await snap('failure')
    throw e
  } finally {
    await browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
