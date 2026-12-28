// 客户端和本机工作进程共用。编号持久化到本话设定，界面文案不参与旧版快照。
export const defaultStyle = '纸本水粉漫画，深蓝线条，靛蓝与暖黄色为主，清晰构图，统一角色造型。'

// 旧版直接把预设写进文本。只识别完整原句，作者改写过的文字仍然可见。
const legacy = new Set([
  defaultStyle,
  '黑白日漫，利落的黑色墨线，清晰的黑白块面与细密网点，背景适当留白。',
  '少年漫画，强烈明暗对比，动态透视，夸张而有力的动作和表情。',
  '少女漫画，纤细富有变化的笔触，柔和渐变网点，点缀花瓣与光斑。',
  '青年漫画，写实比例和建筑细节，电影分镜，明暗交错的排线。',
  '日常喜剧漫画，清爽的线条，柔和圆润的造型，轻松生动的表情。',
  '日式彩色漫画，干净轮廓，赛璐璐上色，明亮协调的色块和阴影。',
])

export const artStyles = {
  auto: { label: '自动', hint: '沿用本话的画风文字与原版式规则。', prompt: '' },
  live: {
    label: '真人电影',
    hint: '虚构演员实拍质感，幻想角色可用布偶或实体模型。同场景优先沿用已采纳的真人镜头。',
    prompt:
      'Photorealistic live-action film still, cinematic 35mm photography, natural textures, soft fill light on faces, shallow depth of field.',
  },
  gouache: {
    label: '纸本水粉',
    hint: '不透明色块与纸张纹理，适合温暖的绘本。',
    prompt: 'Hand-painted gouache on textured paper, layered opaque brushstrokes and soft edges.',
  },
  ink: {
    label: '中式水墨',
    hint: '用墨色层次、晕染与留白表现空间。',
    prompt: 'Traditional Chinese ink wash painting on rice paper, expressive brushwork and negative space.',
  },
  model: {
    label: '立体动画风',
    hint: '立体造型、柔和棚光和细致材质。',
    prompt: 'Stylized 3D character rendering, sculpted shapes, tactile materials and soft studio lighting.',
  },
  manga: {
    label: '日式黑白',
    hint: '黑色墨线、清晰块面和网点。',
    prompt: 'Black and white Japanese manga, confident ink contours, solid blacks and delicate screentones.',
  },
  cel: {
    label: '日式彩漫',
    hint: '清晰轮廓、赛璐璐明暗与鲜明色块。',
    prompt: 'Japanese manga, clean contours, crisp cel shading and strong graphic shapes.',
  },
  action: {
    label: '少年漫画',
    hint: '动态透视、强烈明暗和有力的动作。',
    prompt: 'Shonen manga, dynamic perspective, bold shadows and expressive action.',
  },
  romantic: {
    label: '少女漫画',
    hint: '纤细笔触、柔和渐变和光斑。',
    prompt: 'Shojo manga, delicate flowing linework, soft gradients and luminous highlights.',
  },
  drama: {
    label: '青年漫画',
    hint: '写实比例、建筑细节和排线。',
    prompt: 'Seinen manga with realistic proportions, detailed environments and fine crosshatching.',
  },
  everyday: {
    label: '日常治愈',
    hint: '圆润造型、轻快线条和自然表情。',
    prompt: 'Slice-of-life comic, gentle rounded forms, clear linework, warm relaxed expressions.',
  },
  custom: { label: '自定义', hint: '自由描述媒介、笔触、光影和质感。', prompt: '' },
}

export type ArtStyle = keyof typeof artStyles

export function isArtStyle(value: unknown): value is ArtStyle {
  return typeof value === 'string' && Object.hasOwn(artStyles, value)
}

export function styleNotes(key: ArtStyle, text: string) {
  return key !== 'auto' && legacy.has(text) ? '' : text
}

export function styleDirection(key: ArtStyle, text: string, mono: boolean) {
  if (key === 'auto') return text
  const grayscale =
    mono && key !== 'manga'
      ? key === 'live'
        ? 'Black and white photography, monochrome only.'
        : 'Black and white, monochrome only.'
      : ''
  return [artStyles[key].prompt, styleNotes(key, text).trim(), grayscale].filter(Boolean).join(' ')
}
