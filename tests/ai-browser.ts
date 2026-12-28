import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { unzipSync } from 'fflate'
import { setTimeout as pause } from 'node:timers/promises'
import type { AiJob, AiStatus } from '../lib/ai/types'

async function check() {
  const baseURL = process.env.APP_ORIGIN!
  const password = process.env.STUDIO_TEST_PASSWORD!
  assert.ok(
    password && new URL(baseURL).hostname === '127.0.0.1' && process.env.STUDIO_AI === 'local',
    '请使用隔离测试入口',
  )
  const browser = await chromium.launch()
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  const req = context.request
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('dialog', (d) => void d.accept())
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== baseURL) {
      errors.push('非本站请求')
      return route.abort()
    }
    return route.continue()
  })
  page.setDefaultTimeout(10000)
  const root = '.local/checks/'
  await mkdir(root, { recursive: true })
  const snap = (name: string) => page.screenshot({ path: root + 'ai-' + name + '.png', fullPage: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '本地 AI 创作' })
  const inside = (name: string | RegExp) =>
    dialog.getByRole('button', { name, exact: typeof name === 'string' })
  async function generate(name: RegExp, leave = false) {
    const accepted = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/api/ai/jobs'),
    )
    await inside(name).click()
    const response = await accepted
    assert.equal(response.status(), 202)
    const job: AiJob = await response.json()
    if (leave) {
      await inside('关闭本地 AI').click()
      await page.getByLabel('对白', { exact: true }).fill('星空亮起来了！')
      await button('保存草稿').click()
      await page.getByText('已保存', { exact: true }).first().waitFor()
      await page.reload()
    }
    const start = Date.now()
    for (let i = 0; i < 150; i++) {
      const result = await req.get('/api/ai/jobs/' + job.id)
      assert.equal(result.status(), 200)
      const info: AiJob = await result.json()
      assert.ok(!('snapshot' in info))
      if (info.status === 'ready') {
        console.log(job.kind, '完成', Math.round((Date.now() - start) / 1000), '秒')
        return info
      }
      assert.ok(['queued', 'running'].includes(info.status), info.error || info.status)
      await pause(750)
    }
    throw Error('模型运行超出本轮测试等待时间')
  }
  try {
    for (const url of [
      '/api/ai/status',
      '/api/ai/jobs',
      '/api/ai/results/none/image',
      '/api/chapters/none/ai-settings',
    ])
      assert.equal((await req.get(url)).status(), 401)
    await page.goto('/login')
    await page.getByLabel('管理员账号').fill('admin')
    await page.locator('input[name=password]').fill(password)
    await button('登录工作台').click()
    await page.waitForURL('**/studio')
    let status: AiStatus | undefined
    for (let i = 0; i < 35; i++) {
      status = await (await req.get('/api/ai/status')).json()
      if (status?.online) break
      await pause(500)
    }
    assert.ok(status?.enabled && status.online, status?.storyboard || '请检查本机工作进程')
    assert.equal(status.storyboard, null)
    assert.equal(status.image, null)
    assert.equal(
      (await req.post('/api/ai/jobs', { headers: { origin: 'https://example.org' }, data: {} })).status(),
      403,
    )
    await button('新建作品').first().click()
    await page.getByLabel('作品名称').fill('星光来信')
    await page.getByLabel('故事内容').fill('雨夜，白色小机器人阿点把一颗金色的星星举向天文馆。星光亮了起来。')
    await button('开始创作').click()
    await page.waitForURL('**/studio/episodes/*')
    const id = new URL(page.url()).pathname.split('/').at(-1)
    await button('AI 分镜').click()
    const count = dialog.getByLabel('目标格数')
    await count.selectOption('8')
    await inside('日漫四格').click()
    await dialog.getByRole('group', { name: '画框预览，共 2 页' }).waitFor()
    const right = await dialog.getByTitle('第 2 格 · 1:1').boundingBox()
    const left = await dialog.getByTitle('第 3 格 · 1:1').boundingBox()
    assert.ok(right && left && right.x > left.x)
    await dialog.getByLabel('第 2 页版式').selectOption('manga')
    assert.equal(await count.inputValue(), '9')
    await dialog.getByLabel('成品颜色').selectOption('color')
    await dialog.getByLabel('对白排版').selectOption('horizontal')
    await snap('manga')
    await inside('竖向条漫').click()
    await count.selectOption('1')
    const story = dialog.getByLabel('选取故事片段')
    await story.evaluate((el) => {
      const box = el as HTMLTextAreaElement
      box.setSelectionRange(0, box.value.indexOf('。') + 1)
    })
    await inside('使用选中片段').click()
    await dialog.getByText(/本次只生成第/).waitFor()
    await generate(/生成分镜/)
    const field = dialog.getByLabel('提案 1 画面')
    await field.waitFor()
    assert.ok((await field.inputValue()).length)
    await field.fill('雨夜的天文馆前，小机器人阿点举着一颗金色的星星。')
    await inside('整份替换').click()
    await snap('proposal')
    await inside('采纳分镜').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(
      await page.getByLabel('画面描述', { exact: true }).inputValue(),
      '雨夜的天文馆前，小机器人阿点举着一颗金色的星星。',
    )
    await button('角色与画风').click()
    await inside('添加角色').waitFor()
    if (!(await dialog.getByLabel('角色名', { exact: true }).count())) await inside('添加角色').click()
    await dialog.getByLabel('角色名').fill('阿点')
    await dialog
      .getByLabel('外观与特征')
      .fill('白色方头的履带机器人，黑色面板，两只发亮的蓝色眼睛，一根橙色天线。')
    await inside('侧面').click()
    assert.equal(await inside('侧面').getAttribute('aria-pressed'), 'true')
    await generate(/生成角色图/)
    await dialog.getByAltText('候选预览').waitFor()
    await snap('portrait')
    await inside('采用这张').click()
    await dialog.getByText(/角色图已更新/).waitFor()
    await inside('AI 生图').click()
    const dot = inside(/^(1 · )?阿点$/)
    if ((await dot.getAttribute('aria-pressed')) !== 'true') await dot.click()
    assert.equal(await dot.getAttribute('aria-pressed'), 'true')
    await inside('4:3').click()
    await snap('drawing')
    await page.setViewportSize({ width: 390, height: 844 })
    await snap('mobile')
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
    await page.setViewportSize({ width: 1440, height: 960 })
    const image = await generate(/生成本格/, true)
    const imageURL = '/api/ai/results/' + image.resultId + '/image'
    const preview = await req.get(imageURL)
    assert.equal(preview.status(), 200)
    assert.match(preview.headers()['cache-control'], /no-store/)
    assert.equal((await req.get('/api/images/' + image.resultId)).status(), 404)
    await button('AI 生图').click()
    await dialog.getByAltText('候选预览').waitFor()
    await inside('采用这张').scrollIntoViewIfNeeded()
    await snap('candidate')
    await inside('采用这张').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.getByLabel('对白', { exact: true }).inputValue(), '星空亮起来了！')
    await button('上架书架').click()
    await button('确认上架').click()
    await page.getByText('阅读书架版').waitFor()
    await snap('adopted')
    const pack = await req.get('/api/chapters/' + id + '/export')
    assert.equal(pack.status(), 200)
    const files = unzipSync(await pack.body())
    assert.ok(files['001.jpg'] && files['cover.jpg'])
    assert.ok(!Buffer.from(files['manifest.json']).toString().includes('snapshot'))
    await button('AI 生图').click()
    await dialog.getByLabel('使用本话画格作为参考图').selectOption({ index: 1 })
    const ref = dialog.getByAltText('参考图', { exact: true })
    const original = await ref.getAttribute('src')
    await inside('裁剪参考').click()
    await dialog.getByAltText('拖动选择参考区域').press('ArrowRight')
    await inside('确认裁剪').scrollIntoViewIfNeeded()
    await snap('crop')
    await inside('确认裁剪').click()
    await inside('改用原图').waitFor()
    assert.notEqual(await ref.getAttribute('src'), original)
    await inside('改用原图').click()
    assert.equal(await ref.getAttribute('src'), original)
    await inside('恢复原图').click()
    await dialog.waitFor({ state: 'hidden' })
    await button('上传画面')
      .first()
      .waitFor({ timeout: 1000 })
      .catch(async () => {
        await page.getByText('上传画面', { exact: true }).waitFor()
      })
    const stillLive = await req.get('/api/chapters/' + id + '/export')
    assert.deepEqual(unzipSync(await stillLive.body())['001.jpg'], files['001.jpg'])
    await context.clearCookies()
    assert.equal((await req.get(imageURL)).status(), 401)
    assert.deepEqual(errors, [])
    console.log('真实本机分镜、角色、参考生图、异步改稿、采纳、导出、恢复与私有权限均通过。')
  } catch (e) {
    await snap('failure')
    throw e
  } finally {
    await browser.close()
  }
}
check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
