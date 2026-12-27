import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { unzipSync, strFromU8 } from 'fflate'
import type { Chapter } from '../lib/types'
import { imageExists, readImage, storeImage } from '../lib/images'
import { buildArchive, renderPanel } from '../lib/render'

async function upload() {
  const data = await sharp({ create: { width: 300, height: 300, channels: 3, background: 'red' } })
    .png()
    .toBuffer()
  return storeImage(new File([new Uint8Array(data)], '自己的画稿.png', { type: 'image/png' }))
}
test('只接收支持的静态位图，发布引用只接受本地存在的素材', async () => {
  await assert.rejects(storeImage(new File(['text'], 'photo.png', { type: 'image/png' })))
  await assert.rejects(
    storeImage(new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'a.png', { type: 'image/png' })),
  )
  assert.equal(await imageExists('/api/images/unknown'), false)
  const url = await upload()
  assert.match(url, /^\/api\/images\/[a-f0-9-]{36}$/)
  assert.ok(await imageExists(url))
  assert.equal((await sharp(await readImage(url)).metadata()).width, 300)
})
test('公众号包只导出成品与公开文案，长对白保留可读区域，预览可离线打开', async () => {
  const image = await upload()
  const ch: Chapter = {
    id: 'c1',
    number: 1,
    publicationId: 'visible',
    revision: 1,
    workId: 'w',
    mode: 'single',
    topics: ['生活'],
    template: 'daily',
    updatedAt: '',
    story: '故事私稿',
    title: '<标题>',
    workTitle: '作品',
    panels: [
      { id: 'p1', description: '秘密描述', dialogue: '雨夜的对白'.repeat(34), image },
      { id: 'p2', description: '秘密描述', dialogue: '', image },
    ],
  }
  const pic = await renderPanel(ch.panels[0])
  const plain = await renderPanel(ch.panels[1])
  assert.ok((await sharp(pic).metadata()).height! > (await sharp(plain).metadata()).height!)
  const files = unzipSync(await buildArchive(ch))
  assert.deepEqual(
    Object.keys(files).sort(),
    [
      '001.jpg',
      '002.jpg',
      'cover.jpg',
      'manifest.json',
      '上传说明.txt',
      '标题与摘要.txt',
      '正文.txt',
      '预览.html',
    ].sort(),
  )
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  assert.equal(manifest.title, ch.title)
  assert.equal(strFromU8(files['标题与摘要.txt']).split('\n')[0], ch.title)
  assert.match(strFromU8(files['正文.txt']), /^《<标题>》/)
  for (const page of manifest.pages) {
    const info = await sharp(files[page.file]).metadata()
    assert.equal(page.width, info.width)
    assert.equal(page.height, info.height)
    assert.ok(files[page.file].length <= 900_000)
  }
  const html = strFromU8(files['预览.html'])
  assert.match(html, /<title>&lt;标题&gt;<\/title>/)
  assert.match(html, /001.jpg[\s\S]*002.jpg/)
  assert.ok(!html.includes('<标题>'))
  for (const [name, data] of Object.entries(files)) {
    if (!name.endsWith('.jpg'))
      assert.doesNotMatch(strFromU8(data), /秘密描述|故事私稿|\/api\/|https?:\/\//)
  }
})

test('对白保留手工分行，换行符统一，画面下留出气泡位置', async () => {
  const panel = { id: 'p1', description: '', dialogue: '', image: await upload() }
  const render = (dialogue: string) => renderPanel({ ...panel, dialogue })
  const one = await render('你好 我在路上。')
  const two = await render('你好\n我在路上。')
  assert.ok((await sharp(two).metadata()).height > (await sharp(one).metadata()).height)
  assert.deepEqual(two, await render('你好\r\n我在路上。'))
  assert.deepEqual(await render('\u200b'), await render(''))
  const many = await render('甲\n乙\n'.repeat(64))
  const { height, width } = await sharp(many).metadata()
  assert.ok(height > width * 4)
  assert.ok(many.length <= 900_000)
})

test('细节密集的高分辨率画稿会适当缩小，成品不超过 900 KB', async () => {
  const noise = await sharp({
    create: {
      width: 1080,
      height: 2160,
      channels: 3,
      background: '#fff',
      noise: { type: 'gaussian', mean: 128, sigma: 100 },
    },
  })
    .jpeg({ quality: 97 })
    .toBuffer()
  const image = await storeImage(new File([new Uint8Array(noise)], '纹理.jpg', { type: 'image/jpeg' }))
  const data = await renderPanel({ id: 'noise', description: '', image, dialogue: '海浪，星辰和晨光。' })
  const { width, height } = await sharp(data).metadata()
  assert.ok(width < 1080 && height > 2 * width)
  assert.ok(data.length <= 900_000)
})

test('已有冻结图时，连载包按序复用 JPEG，原稿缺失仍可导出', async () => {
  const panels = ['p1', 'p2'].map((id) => ({ id, description: '', dialogue: '', image: null }))
  const ch: Chapter = {
    id: 'c2',
    number: 2,
    publicationId: 'frozen',
    revision: 3,
    workId: 'w',
    mode: 'serial',
    topics: [],
    template: 'free',
    updatedAt: '',
    story: '',
    title: '下一话',
    workTitle: '天文馆',
    panels,
  }
  const frozen = await Promise.all(
    ['yellow', 'blue'].map((background, i) =>
      sharp({ create: { width: 1080, height: 720 + i, channels: 3, background } })
        .jpeg()
        .toBuffer(),
    ),
  )
  const calls: number[] = []
  const files = unzipSync(
    await buildArchive(ch, async (index) => {
      calls.push(index)
      return frozen[index]
    }),
  )
  assert.deepEqual(calls, [0, 1])
  assert.deepEqual(JSON.parse(strFromU8(files['manifest.json'])), {
    title: '天文馆 · 下一话',
    cover: 'cover.jpg',
    pages: [
      { file: '001.jpg', width: 1080, height: 720 },
      { file: '002.jpg', width: 1080, height: 721 },
    ],
  })
  assert.ok(Buffer.from(files['001.jpg']).equals(frozen[0]))
  assert.ok(Buffer.from(files['002.jpg']).equals(frozen[1]))
  assert.equal((await sharp(files['cover.jpg']).metadata()).format, 'jpeg')
})
