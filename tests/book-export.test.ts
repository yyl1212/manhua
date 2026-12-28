import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import sharp from 'sharp'
import { buildBook } from '../lib/book-export'
import { groupPages } from '../app/(private)/read/[id]/page-groups'

async function examplePages() {
  const portrait = sharp({ create: { width: 600, height: 900, channels: 3, background: '#2277a0' } })
  return [
    await portrait.clone().jpeg().toBuffer(),
    await portrait.clone().rotate(90).toColourspace('b-w').jpeg().toBuffer(),
  ]
}

test('CBZ 只存按阅读顺序零补齐的成品 JPEG，文件内容不变', async () => {
  const pages = await examplePages()
  const archive = unzipSync(await buildBook('cbz', pages, true))
  assert.deepEqual(Object.keys(archive), ['001.jpg', '002.jpg'])
  assert.deepEqual(Buffer.from(archive['001.jpg']), pages[0])
  assert.deepEqual(Buffer.from(archive['002.jpg']), pages[1])
})

test('PDF 保留纵横页比例与原始 JPEG，不反转书页或镜像画面', async () => {
  const pages = await examplePages()
  for (const rtl of [true, false]) {
    const book = await buildBook('pdf', pages, rtl)
    const pdf = book.toString('latin1')
    assert.ok(pdf.startsWith('%PDF-1.'))
    assert.ok(pdf.includes(rtl ? '/Direction /R2L' : '/Direction /L2R'))
    assert.match(pdf, /\/Count 2\b/)
    assert.ok(pdf.indexOf('/Width 600 /Height 900') < pdf.indexOf('/Width 900 /Height 600'))
    assert.match(pdf, /\/ColorSpace \/DeviceGray/)
    assert.match(pdf, /\/ColorSpace \/DeviceRGB/)
    assert.ok(book.indexOf(pages[0]) > 0 && book.indexOf(pages[1]) > book.indexOf(pages[0]))
    const xref = Number(/startxref\n(\d+)\n%%EOF\s*$/.exec(pdf)?.[1])
    assert.ok(pdf.startsWith('xref\n', xref))
    const entries = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)]
    assert.equal(entries.length, 8)
    entries.forEach(([_, offset], i) => assert.ok(pdf.startsWith(i + 1 + ' 0 obj', Number(offset))))
  }
})

test('缺页、超限或非 JPEG 的成品不能导出电子书', async () => {
  await assert.rejects(buildBook('pdf', [], true))
  await assert.rejects(buildBook('cbz', Array(49).fill(Buffer.alloc(1)), true))
  const png = await sharp({ create: { width: 20, height: 30, channels: 3, background: '#abc' } })
    .png()
    .toBuffer()
  await assert.rejects(buildBook('pdf', [png], true))
  await assert.rejects(buildBook('cbz', [png], true))
})

test('右起双页按故事顺序配对，跨页与非日漫画页各自独占，奇数页无遗漏', () => {
  assert.deepEqual(groupPages(8, [3, 5]), [[1, 2], [3], [4], [5], [6, 7], [8]])
  assert.deepEqual(groupPages(3, [1, 2, 3]), [[1], [2], [3]])
  assert.deepEqual(groupPages(2, []), [[1, 2]])
})
