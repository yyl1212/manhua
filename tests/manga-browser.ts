import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { unzipSync } from 'fflate'
import { chromium, type Locator } from 'playwright'

const scenes = [
  '阿点从窗边抬头',
  '一颗星星闪烁',
  '阿点伸出手',
  '星星飞了下来',
  '小屋里亮起微光',
  '阿点轻轻挥手',
  '夜空中出现一条光带',
  '星星回到了家',
]

async function bounds(locator: Locator) {
  const box = await locator.boundingBox()
  assert.ok(box && box.width && box.height, '画布元素应当可见')
  return box
}

async function check() {
  const { APP_ORIGIN: baseURL, STUDIO_TEST_PASSWORD: password, STUDIO_DATA_DIR } = process.env
  assert.ok(
    baseURL &&
      new URL(baseURL).hostname === '127.0.0.1' &&
      password &&
      STUDIO_DATA_DIR &&
      basename(STUDIO_DATA_DIR).startsWith('mh-e2e-') &&
      process.env.SITE_VISIBILITY === 'private' &&
      process.env.STUDIO_AI === 'off',
    '请通过 npm run test:manga 启动隔离测试',
  )
  const out = '.local/checks/manga/'
  await mkdir(out, { recursive: true, mode: 0o700 })
  const desktop = { width: 1440, height: 960 }
  const mobile = { width: 390, height: 844 }
  const browser = await chromium.launch()
  const context = await browser.newContext({ baseURL, viewport: desktop, hasTouch: true })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue()
    errors.push('非本站请求')
    return route.abort()
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const snap = (name: string) => page.screenshot({ path: out + name + '.png' })
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  async function download(format: 'cbz' | 'pdf') {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: '导出 ' + format.toUpperCase() }).click(),
    ])
    assert.ok(file.suggestedFilename().endsWith('.' + format))
    return readFile(await file.path())
  }

  try {
    await page.goto('/login')
    await field('管理员账号').fill('admin')
    await page.locator('input[name=password]').fill(password)
    await button('登录工作台').click()
    await page.waitForURL('**/studio')
    await button('新建作品').first().click()
    await field('作品名称').fill('星星回家')
    await page.getByLabel('故事内容').fill(scenes.join('\n'))
    await button('开始创作').click()
    await page.waitForURL('**/studio/episodes/*')
    const id = new URL(page.url()).pathname.split('/').at(-1)
    const url = '/api/chapters/' + id + '/export?format='
    assert.equal((await context.request.get(url + 'pdf')).status(), 404)
    page.once('dialog', (d) => d.accept())
    await field('本话版式').selectOption('mangaAction')
    await page.getByText('第 1 / 2 页', { exact: true }).waitFor()
    await field('对白').fill('看，星星！')
    await field('气泡形状').selectOption('burst')
    await field('画面效果').selectOption('focus')
    await field('拟声字').fill('叮')
    const handle = button('移动气泡')
    await handle.scrollIntoViewIfNeeded()
    const position = () => handle.evaluate((e) => [e.style.left, e.style.top])
    const before = await position()
    const box = await bounds(handle)
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 58, y + 37, { steps: 6 })
    await page.mouse.up()
    const moved = await position()
    assert.ok(parseFloat(moved[0]) < parseFloat(before[0]) && parseFloat(moved[1]) > parseFloat(before[1]))

    for (const [i, scene] of scenes.entries()) {
      if (i) await button(i === 4 ? '下一页' : '下一格').click()
      assert.equal(await field('画面描述').inputValue(), scene)
      assert.equal(await field('本格画幅').inputValue(), ['2:1', '1:1', '1:1', '2:1'][i % 4])
      if (i === 1) {
        await button('调整第 2 行分隔线').press('Shift+ArrowLeft')
        await field('分隔线倾斜').press('ArrowRight')
        await field('行高权重').press('ArrowRight')
        await field('拟声字').fill('呼')
        const row = () =>
          Promise.all(['右格宽度', '分隔线倾斜', '行高权重'].map((name) => field(name).inputValue()))
        const originalRow = await row()
        assert.deepEqual(originalRow.slice(1), ['1', '101'])
        for (const [action, position] of [
          ['下移本格', 3],
          ['上移本格', 2],
        ] as const) {
          await button(action).click()
          assert.equal(await button(`选择第 ${position} 格`).getAttribute('aria-pressed'), 'true')
          assert.equal(await field('画面描述').inputValue(), scene)
          assert.equal(await field('拟声字').inputValue(), '呼')
          assert.deepEqual(await row(), originalRow)
        }
        // 恢复行高，便于重载后对照第一格的气泡坐标。
        await field('行高权重').press('ArrowLeft')
      }
      if (i === 4) await field('本格色彩').selectOption('color')
      await field('选择画面文件').setInputFiles('assets/star-' + ((i % 6) + 1) + '.jpg')
      await button('替换图片').waitFor()
    }
    await button('保存草稿').click()
    await page.getByText('已保存', { exact: true }).first().waitFor()
    await page.reload()
    assert.equal(await field('本话版式').inputValue(), 'mangaAction')
    assert.equal(await field('对白').inputValue(), '看，星星！')
    assert.equal(await field('气泡形状').inputValue(), 'burst')
    assert.equal(await field('画面效果').inputValue(), 'focus')
    assert.equal(await field('拟声字').inputValue(), '叮')
    assert.deepEqual(await position(), moved)
    await button('选择第 2 格').click()
    assert.ok(Number(await field('右格宽度').inputValue()) > 50)
    await button('下一页').click()
    assert.equal(await field('本格色彩').inputValue(), 'color')
    await button('上一页').click()
    await button('选择第 1 格').click()
    await snap('editor')
    await page.setViewportSize(mobile)
    await fits()
    await handle.scrollIntoViewIfNeeded()
    await snap('editor-mobile')
    await button('预览').click()
    const preview = page.getByRole('dialog')
    const pages = preview.locator('[data-manga-page]')
    await pages.nth(1).waitFor()
    assert.equal(await pages.count(), 2)
    for (const sheet of await pages.all()) {
      const images = sheet.locator('image')
      assert.equal(await images.count(), 4)
      // 斜切后原图可伸到裁剪区域外，比较实际可见的画格边线。
      const second = await bounds(sheet.locator('[data-panel-index="1"] > polygon'))
      const third = await bounds(sheet.locator('[data-panel-index="2"] > polygon'))
      assert.ok(second.x > third.x && second.y === third.y, '中间两格按右起顺序排列')
    }
    assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await snap('preview-mobile')
    await button('关闭预览').click()
    await page.setViewportSize(desktop)
    await button('上架书架').click()
    await button('确认上架').click()
    await page.getByText('阅读书架版').waitFor()
    // 切换草稿的跨页设置后，书架与导出仍应指向确认上架的两页。
    page.once('dialog', (d) => d.accept())
    await field('本页版式').selectOption('mangaSpread')
    await page.getByText('第 1 / 5 页', { exact: true }).waitFor()
    await button('保存草稿').click()
    await page.getByText('已保存', { exact: true }).first().waitFor()
    const pdf = await download('pdf')
    assert.ok(pdf.includes('%PDF-') && pdf.includes('/Direction /R2L') && pdf.includes('/Count 2 '))
    const cbz = unzipSync(await download('cbz'))
    assert.deepEqual(Object.keys(cbz), ['001.jpg', '002.jpg'])
    assert.equal((await context.request.get(url + 'other')).status(), 400)

    await page.goto('/read/' + id)
    const first = page.getByAltText('第 1 页')
    const second = page.getByAltText('第 2 页')
    await first.waitFor()
    assert.equal(await button('单页').getAttribute('aria-pressed'), 'true')
    await button('双页').click()
    await second.waitFor()
    for (const [i, locator] of [first, second].entries()) {
      const src = await locator.evaluate(async (img: HTMLImageElement) => {
        await img.decode()
        return img.getAttribute('src')
      })
      assert.ok(src && src.startsWith('/media/') && src.endsWith('/' + (i + 1)))
      const jpeg = await (await context.request.get(src)).body()
      assert.ok(jpeg.equals(cbz['00' + (i + 1) + '.jpg']))
      assert.ok(pdf.includes(jpeg))
    }
    const left = await bounds(second)
    assert.ok(left.x + left.width <= (await bounds(first)).x)
    await snap('reader')
    await button('单页').click()
    await page.keyboard.press('ArrowLeft')
    await first.waitFor({ state: 'hidden' })
    assert.ok(await button('下一页').isDisabled())
    await page.reload()
    await button('继续阅读 · 第 2 页').click()
    await second.waitFor()
    await page.keyboard.press('ArrowRight')
    await first.waitFor()
    await button('双页').click()
    await second.waitFor()
    await page.setViewportSize(mobile)
    await second.waitFor({ state: 'hidden' })
    assert.ok(await button('双页').isHidden())
    await fits()
    await snap('reader-mobile')
    await button('下一页').tap()
    await second.waitFor()
    await button('滚动').tap()
    await first.waitFor()
    await fits()
    await context.clearCookies()
    for (const format of ['pdf', 'cbz']) assert.equal((await context.request.get(url + format)).status(), 401)
    assert.deepEqual(errors, [])
    console.log(
      '日漫验收通过，覆盖两页八格、气泡拖动、分隔线、刷新、预览、私有上架、右起翻页、手机与电子书下载。',
    )
  } catch (error) {
    if (new URL(page.url()).pathname !== '/login') await snap('failure')
    throw error
  } finally {
    await browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
