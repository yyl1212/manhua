import { zipSync } from 'fflate'
import sharp from 'sharp'

type Format = 'pdf' | 'cbz'

/** 电子书只接收已冻结的成品页，保持原始排序和 JPEG 字节。 */
export async function buildBook(format: Format, pages: Buffer[], rtl: boolean): Promise<Buffer> {
  if (!pages.length || pages.length > 48) throw Error('成品页数不正确')
  const images = await Promise.all(
    pages.map(async (data) => {
      const { format, width, height, channels } = await sharp(data).metadata()
      if (format !== 'jpeg' || !width || !height || (channels !== 1 && channels !== 3))
        throw Error('成品必须为灰度或彩色 JPEG')
      return { data, width, height, space: channels === 1 ? 'DeviceGray' : 'DeviceRGB' }
    }),
  )
  if (format === 'cbz') {
    const files: Record<string, Uint8Array> = {}
    pages.forEach((data, i) => {
      files[String(i + 1).padStart(3, '0') + '.jpg'] = data
    })
    return Buffer.from(zipSync(files, { level: 0 }))
  }

  // 仅生成图片页 PDF。对象 1 是根目录，2 是页树，随后每页依次为页面、绘图指令与图像。
  const chunks: Buffer[] = []
  const offsets: number[] = []
  let size = 0
  function push(part: string | Buffer) {
    const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part
    chunks.push(bytes)
    size += bytes.length
  }
  function object(dict: string, stream?: Buffer) {
    offsets.push(size)
    push(offsets.length + ' 0 obj\n<< ' + dict)
    if (stream) {
      push(' /Length ' + stream.length + ' >>\nstream\n')
      push(stream)
      push('\nendstream')
    } else {
      push(' >>')
    }
    push('\nendobj\n')
  }
  push('%PDF-1.6\n%\xe2\xe3\xcf\xd3\n')
  object('/Type /Catalog /Pages 2 0 R /ViewerPreferences << /Direction ' + (rtl ? '/R2L' : '/L2R') + ' >>')
  const kids = images.map((_, i) => 3 + 3 * i + ' 0 R').join(' ')
  object('/Type /Pages /Count ' + images.length + ' /Kids [' + kids + ']')
  for (const { data, width, height, space } of images) {
    const id = offsets.length + 1
    // 通常以 144 dpi 展示。超长条漫按比例限制在常用 PDF 阅读器的页面尺寸范围内。
    const scale = Math.min(0.5, 14400 / Math.max(width, height))
    const w = +(width * scale).toFixed(4),
      h = +(height * scale).toFixed(4)
    object(
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Art ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R`,
    )
    object('', Buffer.from(`q\n${w} 0 0 ${h} 0 0 cm\n/Art Do\nQ\n`))
    object(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${space} /BitsPerComponent 8 /Filter /DCTDecode`,
      data,
    )
  }
  const xref = size
  push('xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n')
  for (const offset of offsets) push(String(offset).padStart(10, '0') + ' 00000 n \n')
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return Buffer.concat(chunks, size)
}
