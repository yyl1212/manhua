import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { unzipSync } from 'fflate'

async function check() {
  const baseURL = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000'
  if (new URL(baseURL).hostname !== '127.0.0.1') throw Error('浏览器测试仅访问本机')
  const browser = await chromium.launch()
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 940 } })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(12000)
  const snap = async (name: string) => {
    await page.screenshot({ path: '.local/checks/' + name + '.png', fullPage: true })
  }
  try {
    await mkdir('.local/checks', { recursive: true })
    await page.goto('/studio')
    assert.equal(new URL(page.url()).pathname, '/login')
    await snap('login')
    const guest = context.request
    for (const path of ['/api/images/star-1', '/api/chapters/none/export', '/media/fake/1']) {
      assert.equal((await guest.get(path)).status(), 401, path)
    }
    assert.equal((await guest.post('/api/works', { data: {} })).status(), 401)
    await page.setViewportSize({ width: 390, height: 844 })
    await snap('login-mobile')
    await page.setViewportSize({ width: 1440, height: 940 })
    await page.getByLabel('管理员账号').fill('admin')
    const input = page.locator('input[name=password]')
    await input.fill('intentionally-wrong')
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.getByText('账号或密码错误').waitFor()
    const password = process.env.STUDIO_TEST_PASSWORD
    assert.ok(password, '请在专用测试库中使用临时账号')
    await input.fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.waitForURL('**/studio')
    const aiStatus = await guest.get('/api/ai/status')
    assert.equal(aiStatus.status(), 200)
    assert.equal((await aiStatus.json()).enabled, false)
    assert.equal((await guest.get('/api/ai/jobs?chapterId=none')).status(), 503)
    await page.getByText('借一颗星', { exact: true }).first().waitFor()
    await snap('studio')
    await page.getByRole('link', { name: '我的书架' }).first().click()
    await page.waitForURL(baseURL + '/')
    await page.locator('a[href^="/read/"]').first().click()
    await page.waitForURL('**/read/*')
    const shot = page.locator('img[src^="/media/"]').first()
    await shot.waitFor()
    const media = await shot.getAttribute('src')
    assert.equal((await guest.get(media!)).status(), 200)
    const id = new URL(page.url()).pathname.split('/').at(-1)
    const url = '/api/chapters/' + id + '/export'
    const zip = await guest.get(url)
    assert.equal(zip.status(), 200)
    assert.ok(unzipSync(await zip.body())['006.jpg'])
    await page.setViewportSize({ width: 390, height: 844 })
    await snap('read-mobile')
    await page.goto('/studio/episodes/' + id)
    const layout = page.getByLabel('本话版式', { exact: true })
    assert.equal(await layout.inputValue(), '')
    for (const [value, count, ratio] of [
      ['strip', 6, '4:3'],
      ['duo', 3, '3:4'],
      ['grid', 2, '1:1'],
      ['cinema', 2, '2:1'],
    ] as const) {
      page.once('dialog', (d) => d.accept())
      await layout.selectOption(value)
      assert.equal(await page.getByLabel('本格画幅', { exact: true }).inputValue(), ratio)
      await page.getByRole('button', { name: '预览', exact: true }).click()
      const preview = page.getByRole('dialog')
      await preview.locator('figure').first().waitFor()
      assert.equal(await preview.locator('section').count(), count)
      assert.equal(await preview.locator('figure').count(), 6)
      assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      if (value === 'cinema') await snap('cinema-preview')
      await page.getByRole('button', { name: '关闭预览' }).click()
    }
    await page.getByLabel('本格画幅', { exact: true }).selectOption('3:2')
    await page.getByRole('button', { name: '保存草稿' }).click()
    await page.getByText('已保存', { exact: true }).first().waitFor()
    await page.reload()
    assert.equal(await layout.inputValue(), 'cinema')
    assert.equal(await page.getByLabel('本格画幅', { exact: true }).inputValue(), '3:2')
    assert.ok(unzipSync(await (await guest.get(url)).body())['006.jpg'])
    await page.setViewportSize({ width: 1440, height: 940 })
    await page.goto('/studio')
    await page.getByRole('button', { name: '新建作品', exact: true }).first().click()
    await page.getByLabel('作品名称').fill('本地验证作品')
    await page.getByLabel('故事内容').fill('阿点对着夜空说：“晚安。”')
    await page.getByRole('button', { name: '开始创作' }).click()
    await page.waitForURL('**/studio/episodes/*')
    assert.equal(await page.getByRole('button', { name: 'AI 生图', exact: true }).count(), 0)
    await page.getByLabel('对白', { exact: true }).fill('晚安，星星。')
    const session = await context.cookies()
    await context.clearCookies()
    await page.getByRole('button', { name: '保存草稿' }).click()
    await page.getByRole('link', { name: '重新登录' }).waitFor({ timeout: 3000 })
    assert.equal(await page.getByLabel('对白', { exact: true }).inputValue(), '晚安，星星。')
    await context.addCookies(session)
    await page.locator('input[type=file]').setInputFiles('assets/star-1.jpg')
    await page.getByText('替换图片').first().waitFor()
    await page.getByRole('button', { name: '保存草稿' }).click()
    await page.getByText('已保存', { exact: true }).first().waitFor()
    await snap('editor')
    await page.reload()
    assert.equal(await page.getByLabel('对白', { exact: true }).inputValue(), '晚安，星星。')
    await page.getByRole('button', { name: '上架书架' }).click()
    await page.getByRole('button', { name: '确认上架' }).click()
    await page.getByText('阅读书架版').waitFor()
    await page.getByRole('button', { name: '下架', exact: true }).click()
    await page.getByRole('button', { name: '确认下架' }).click()
    await page.getByRole('button', { name: '上架书架' }).waitFor()
    await page.getByRole('button', { name: '退出登录' }).click()
    await page.waitForURL('**/login')
    for (const p of [url, media!]) assert.equal((await guest.get(p)).status(), 401)
    await page.getByLabel('管理员账号').fill('admin')
    await input.fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.waitForURL('**/studio')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: '修改密码' }).click()
    await snap('password-mobile')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByLabel('当前密码', { exact: true }).fill(password)
    await page.getByLabel('新密码', { exact: true }).fill(password + '-next')
    await page.getByLabel('确认新密码', { exact: true }).fill(password + '-different')
    await page.getByRole('button', { name: '保存新密码' }).click()
    await page.getByText('两次输入的新密码不一致。').waitFor()
    await page.getByLabel('确认新密码', { exact: true }).fill(password + '-next')
    await page.getByRole('button', { name: '保存新密码' }).click()
    await page.waitForURL('**/login')
    assert.equal((await guest.get('/api/images/star-1')).status(), 401)
    await page.getByLabel('管理员账号').fill('admin')
    await input.fill(password + '-next')
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.waitForURL('**/studio')
    assert.deepEqual(errors, [])
    console.log(
      '浏览器验收通过：私有访问、登录、书架、阅读、ZIP、新建、上传、保存、登录过期保留草稿、上架、下架、退出、改密与重新登录。',
    )
  } catch (e) {
    await snap('failure')
    throw e
  } finally {
    await browser.close()
  }
}
check().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
