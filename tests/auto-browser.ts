import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import sharp from 'sharp'
import type { AutoState } from '../lib/ai/auto-types'
import type { AiJob, AiSettings, AiStatus } from '../lib/ai/types'
import { characterSeed } from '../lib/ai/visual'
import { imageSizes } from '../lib/layout'

// 两套画风验收共用故事和版式，由模型识别人物、设计定稿并安排每个镜头。
const title = '风筝的着陆点'
const story = [
  '晴朗的草地上，橘色短发、系绿色发带、穿蓝色背带裤的女孩小满举起红色菱形风筝。',
  '小满拉着线奔跑，让红风筝飞了起来。',
  '风停了，小满惊讶地仰头，看着红风筝朝自己俯冲。',
  '红风筝落在小满头顶，小满双手扶着风筝笑道：“正好当帽子！”',
].join('\n')

async function check() {
  const { APP_ORIGIN: baseURL, STUDIO_TEST_PASSWORD: password, STUDIO_DATA_DIR: dir } = process.env
  assert.ok(
    baseURL &&
      new URL(baseURL).hostname === '127.0.0.1' &&
      password &&
      dir &&
      basename(dir).startsWith('mh-e2e-') &&
      process.env.STUDIO_AI === 'local' &&
      process.env.SITE_VISIBILITY === 'private',
    '请通过隔离浏览器测试入口启动',
  )
  const mode = process.env.STUDIO_TEST_LIVE === '1' ? 'live' : 'auto'
  const out = `.local/checks/${mode}/`
  await mkdir(out, { recursive: true, mode: 0o700 })
  const browser = await chromium.launch()
  const desktop = { width: 1440, height: 1050 }
  const mobile = { width: 390, height: 844 }
  const context = await browser.newContext({ baseURL, viewport: desktop })
  const page = await context.newPage()
  const req = context.request
  const errors: string[] = []
  let starts = 0
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== baseURL) {
      errors.push('非本站请求')
      return route.abort()
    }
    if (request.method() === 'POST') {
      if (url.pathname === '/api/ai/runs') starts++
      if (url.pathname === '/api/ai/jobs' || url.pathname.endsWith('/apply'))
        errors.push('自动流程不应由浏览器单独触发子任务或采纳')
    }
    return route.continue()
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '本地 AI 创作' })
  const progress = page.getByRole('status', { name: '漫画生成进度' })
  const snap = (name: string) => page.screenshot({ path: out + name + '.png' })
  async function get(path: string) {
    assert.match(path, /^\/(api|media)\//)
    const response = await req.get(path, { maxRedirects: 0 })
    assert.equal(response.status(), 200)
    return response
  }
  async function keep(job: AiJob, src: string, file: string, size: [number, number]) {
    assert.ok(job.applied && job.resultId && Number.isInteger(job.seed))
    const bytes = await (await get(src)).body()
    const candidate = await (await get('/api/ai/results/' + job.resultId + '/image')).body()
    assert.ok(bytes.equals(candidate), '草稿图片必须与自动采纳的生成结果一致')
    const { width, height, format } = await sharp(bytes).metadata()
    assert.deepEqual([width, height, format], [...size, 'jpeg'])
    await writeFile(out + file, bytes)
    return { file, width, height, seed: job.seed, sha256: createHash('sha256').update(bytes).digest('hex') }
  }

  try {
    assert.equal((await req.get('/api/ai/runs?chapterId=none')).status(), 401)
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
    assert.ok(status?.enabled && status.online, '请检查本机工作进程')
    assert.equal(status.storyboard, null)
    assert.equal(status.image, null)
    await button('新建作品').first().click()
    await page.getByLabel('作品名称').fill(title)
    await page.getByLabel('故事内容').fill(story)
    await button('开始创作').click()
    await page.waitForURL('**/studio/episodes/*')
    const id = new URL(page.url()).pathname.split('/').at(-1)
    const chapterURL = '/api/chapters/' + id
    const stateURL = '/api/ai/runs?chapterId=' + id + '&since=0'
    const initial: AiSettings = await (await get(chapterURL + '/ai-settings')).json()
    assert.equal(initial.characters.length, 0)
    const checkCast = { name: '本机复核角色', exact: true }
    const fillCheck = page.getByRole('checkbox', checkCast)
    const storyCheck = dialog.getByRole('checkbox', checkCast)
    assert.equal(await fillCheck.isChecked(), false, '未勾选时不应自动复核角色')
    await fillCheck.check()
    await button('AI 分镜').click()
    assert.equal(await storyCheck.isChecked(), true)
    await dialog.getByText(/局部特征.*表情.*动作.*道具.*每格最多重画一次/).waitFor()
    await storyCheck.uncheck()
    await dialog.getByRole('button', { name: '角色与画风', exact: true }).click()
    await dialog.getByText(/连续性.*道具数量.*归属/).waitFor()
    await dialog.getByRole('button', { name: '返回编辑' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await fillCheck.isChecked(), false)
    await button('AI 分镜').click()
    await storyCheck.check()
    const preset = dialog.getByRole('combobox', { name: '画风预设', exact: true })
    const notes = dialog.getByRole('textbox', { name: '画风与共用道具', exact: true })
    assert.equal(await preset.inputValue(), 'auto')
    assert.equal(await notes.inputValue(), initial.style)
    async function planPage() {
      await dialog.getByLabel('目标格数').selectOption('4')
      await dialog.getByRole('button', { name: '日漫四格', exact: true }).click()
    }
    await planPage()
    const color = dialog.getByLabel('成品颜色')
    assert.equal(await color.inputValue(), 'mono')
    await preset.selectOption({ label: '真人电影' })
    assert.equal(await color.inputValue(), 'mono', '选择画风不能更改作者指定的成品颜色')
    assert.equal(await notes.inputValue(), '', '真人电影不应沿用自动模式的默认水粉说明')
    const details = '夕阳逆光，风筝是红色的。'
    await notes.fill(details)
    await page.setViewportSize(mobile)
    const styles = dialog.getByRole('group', { name: '本话画风' })
    await styles.getByText(/黑白摄影/).waitFor()
    await styles.scrollIntoViewIfNeeded()
    assert.ok(await styles.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await snap('live-mobile')
    await styles.getByRole('button', { name: '改为彩色' }).click()
    assert.equal(await color.inputValue(), 'color')
    await dialog.getByRole('button', { name: '角色与画风', exact: true }).click()
    assert.equal(await preset.inputValue(), 'live')
    assert.equal(await notes.inputValue(), details)
    await preset.selectOption('custom')
    await dialog.getByRole('button', { name: 'AI 生图', exact: true }).click()
    assert.equal(await preset.inputValue(), 'custom')
    assert.equal(await notes.inputValue(), details)
    await preset.selectOption('auto')
    await dialog.getByRole('button', { name: 'AI 分镜', exact: true }).click()
    assert.equal(await preset.inputValue(), 'auto')
    assert.equal(await notes.inputValue(), details, '切换预设不应改写自定义说明')
    await notes.fill(initial.style)
    assert.equal(await color.inputValue(), 'color')
    await page.setViewportSize(desktop)
    if (mode === 'live') {
      await preset.selectOption('live')
      await dialog.getByRole('button', { name: '保存设定', exact: true }).click()
      await dialog.getByText('本话设定已保存。').waitFor()
      await page.reload()
      await button('AI 分镜').click()
      assert.equal(await preset.inputValue(), 'live', '刷新后应从草稿读取真人电影画风')
      assert.equal(await notes.inputValue(), '')
      // 版式与视觉复核只在本次生成时选择，刷新后需重新指定。
      await storyCheck.check()
      await planPage()
      await color.selectOption('color')
    }
    assert.equal(await preset.inputValue(), mode)
    await styles.scrollIntoViewIfNeeded()
    await snap('style')
    const generate = dialog.getByRole('button', { name: '一键生成漫画', exact: true })
    await generate.scrollIntoViewIfNeeded()
    await snap('setup')
    let confirmed = false
    page.once('dialog', (d) => {
      confirmed = d.type() === 'confirm'
      void d.accept()
    })
    const started = Date.now()
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/ai/runs')),
      generate.click(),
    ])
    assert.equal(response.request().postDataJSON().checkCast, true)
    assert.ok(confirmed, '一键替换无图草稿前需要作者确认')
    const initialRun = await response.json()
    assert.ok(response.ok(), initialRun.error || '漫画生成启动失败')
    const { run } = initialRun as AutoState
    assert.ok(run && run.status === 'running' && run.phase === 'storyboard')
    await dialog.waitFor({ state: 'hidden' })
    await progress.waitFor()
    await button('停止生成').waitFor()
    await page.reload()
    await progress.waitFor()
    await button('停止生成').waitFor()
    // 刷新后只读进度，不再通过浏览器提交任何生成或采纳请求。
    const timeline: { phase: string; done: number; seconds: number }[] = []
    let complete: AutoState['update']
    while (Date.now() - started < 250_000) {
      const state: AutoState = await (await get(stateURL)).json()
      const current = state.run
      assert.ok(current && current.id === run.id, '刷新后必须延续同一轮生成')
      assert.ok(['running', 'ready'].includes(current.status), current.error ?? current.status)
      const last = timeline.at(-1)
      assert.ok(current.done >= (last?.done ?? 0))
      if (last?.phase !== current.phase || last.done !== current.done) {
        const seconds = Math.round((Date.now() - started) / 1000)
        timeline.push({ phase: current.phase, done: current.done, seconds })
        console.log('自动制稿', current.phase, current.done, '格，累计', seconds, '秒')
      }
      if (current.status === 'ready') {
        assert.equal(current.done, 4)
        assert.equal(current.total, 4)
        complete = state.update
        break
      }
      if (current.done === 1 && last?.done !== current.done) {
        await progress.scrollIntoViewIfNeeded()
        await snap('drawing')
      }
      await pause(1000)
    }
    assert.ok(complete, '整话生成未在规定时间内完成或未返回草稿')
    assert.equal(starts, 1)
    await progress.filter({ hasText: '漫画已生成' }).waitFor()
    assert.match(await progress.innerText(), /4\s*\/\s*4\s*格/)
    await snap('complete')
    const { chapter, settings } = complete
    assert.equal(settings.artStyle ?? 'auto', mode)
    assert.equal(settings.style, initial.style)
    assert.equal(chapter.id, id)
    assert.equal(chapter.publicationId, null)
    assert.equal((await req.get(chapterURL + '/export')).status(), 404)
    assert.equal(chapter.panels.length, 4)
    assert.equal(settings.characters.length, 1)
    const actor = settings.characters[0]
    assert.ok(actor.name.includes('小满') && actor.image && actor.description.trim())
    const jobs: AiJob[] = await (await get('/api/ai/jobs?chapterId=' + id)).json()
    assert.equal(jobs.length, 6, '一份分镜、一张角色定稿、四格画面')
    assert.ok(jobs.every((j) => j.status === 'ready' && j.applied && !('snapshot' in j)))
    const board = jobs.find((j) => j.kind === 'storyboard')?.proposal
    const portrait = jobs.find((j) => j.kind === 'character' && j.target === actor.id)
    assert.ok(board && portrait)
    const reference = await keep(portrait, actor.image, 'character.jpg', imageSizes['1:1'])
    const expected = characterSeed(actor, settings.style, reference.sha256, settings.artStyle)
    if (mode === 'auto') {
      const legacy = JSON.stringify([actor.name, actor.description, initial.style, reference.sha256])
      assert.equal(
        expected,
        createHash('sha256').update(legacy).digest().readUInt32BE(),
        '自动画风应保留旧版种子',
      )
    }
    const images = []
    for (const [i, panel] of chapter.panels.entries()) {
      const ratio = i === 0 || i === 3 ? '2:1' : '1:1'
      assert.equal(panel.frame?.layout, 'mangaAction')
      assert.equal(panel.frame?.ratio, ratio)
      assert.equal(panel.frame?.manga?.color, true)
      const spec = settings.specs.find((s) => s.panelId === panel.id)
      assert.deepEqual(board.panels[i].characterRefs, [actor.id])
      assert.deepEqual(spec?.characterRefs, [actor.id])
      const job = jobs.find((j) => j.kind === 'panel' && j.target === panel.id)
      assert.ok(job && panel.image)
      assert.ok(job.compact && job.castCheck, '已勾选时应记录角色复核状态，且不向页面公开提示词')
      assert.ok(!('rendered' in job) && !('prompt' in job))
      assert.equal(job.seed, expected, '画格种子必须由同一份角色设定、画风和定稿图片计算')
      const bytes = await keep(job, panel.image, 'panel-' + (i + 1) + '.jpg', imageSizes[ratio])
      images.push({
        ...bytes,
        description: panel.description,
        dialogue: panel.dialogue,
        shot: spec?.shot,
        castCheck: job.castCheck,
        castIssue: job.castIssue,
        sceneReference: job.sceneReference,
      })
    }
    assert.equal(new Set([reference, ...images].map((s) => s.sha256)).size, 5)
    await writeFile(
      out + 'record.json',
      JSON.stringify(
        {
          title,
          story,
          artStyle: mode,
          timeline,
          character: { name: actor.name, description: actor.description, ...reference },
          images,
        },
        null,
        2,
      ),
    )
    await page.getByRole('button', { name: /^任务记录/ }).click()
    await dialog
      .getByText(/角色复核通过|复核后已重画|画面可能不一致|复核未得出结论/)
      .nth(3)
      .waitFor()
    const shots = images.filter((i) => i.sceneReference).length
    assert.equal(await dialog.getByText('真人电影 · 同场景续拍', { exact: true }).count(), shots)
    if (mode === 'auto') assert.equal(shots, 0)
    assert.equal(images[0].sceneReference, false)
    for (const [i, { castCheck, castIssue }] of images.entries()) {
      if (castCheck !== 'replaced' && castCheck !== 'flagged') continue
      assert.ok(castIssue, '重画或保留首图时应记录复核原因')
      const row = dialog.getByRole('article').filter({ hasText: `第 ${i + 1} 格` })
      const text = await row.innerText()
      assert.match(text, /重复|缺失|混用|变形|局部特征|表情|动作|道具/)
      assert.match(text, castCheck === 'replaced' ? /复核后已重画/ : /请人工核对.*保留首图/s)
    }
    await snap('reviews')
    await dialog.getByRole('button', { name: '返回编辑' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await button('预览').click()
    const preview = page.getByRole('dialog')
    const sheet = preview.locator('[data-manga-page]')
    await sheet.locator('image').nth(3).waitFor()
    assert.equal(await sheet.count(), 1)
    assert.equal(await sheet.locator('image').count(), 4)
    await snap('preview')
    await page.setViewportSize(mobile)
    assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await snap('preview-mobile')
    await button('关闭预览').click()
    await page.setViewportSize(desktop)
    await button('上架书架').click()
    await button('确认上架').click()
    await page.getByText('阅读书架版').waitFor()
    const zip = await (await get(chapterURL + '/export')).body()
    const files = unzipSync(zip)
    assert.deepEqual(
      Object.keys(files).filter((k) => /^\d+\.jpg$/.test(k)),
      ['001.jpg'],
    )
    await writeFile(out + 'comic.zip', zip)
    await writeFile(out + 'page.jpg', files['001.jpg'])
    await page.goto('/read/' + id)
    const live = page.getByAltText('第 1 页')
    await live.evaluate((el: HTMLImageElement) => el.decode())
    const src = await live.getAttribute('src')
    assert.ok(src && (await (await get(src)).body()).equals(files['001.jpg']))
    await page.setViewportSize(mobile)
    await snap('read-mobile')
    await context.clearCookies()
    assert.equal((await req.get(stateURL)).status(), 401)
    assert.deepEqual(errors, [])
    console.log('一键制稿通过。已记录角色定稿、四格原图、分镜与书架成品，外观一致性需目视复核。')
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
