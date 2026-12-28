// 使用和阅读进度一致的 1 起始页码。跨页和混排中的非日漫页独占一屏。
export function groupPages(count: number, standalone: number[]): number[][] {
  const groups: number[][] = []
  for (let page = 1; page <= count; ) {
    if (page < count && !standalone.includes(page) && !standalone.includes(page + 1)) {
      groups.push([page, page + 1])
      page += 2
    } else groups.push([page++])
  }
  return groups
}
