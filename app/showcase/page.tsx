import { groupPublicWorks, listPublicWorks } from '@/lib/showcase'
import Logo from '@/components/Logo'
import css from './Showcase.module.css'

export const dynamic = 'force-dynamic'

export default async function ShowcasePage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; topic?: string }>
}) {
  const { mode, topic } = await searchParams
  const all = await listPublicWorks()
  const topics = [...new Set(all.flatMap((w) => w.topics))].slice(0, 6)
  const filtered = all.filter((w) => {
    if (mode === 'single' && w.mode !== 'single') return false
    if (mode === 'serial' && w.mode !== 'serial') return false
    if (topic && !w.topics.includes(topic)) return false
    return true
  })
  const groups = groupPublicWorks(filtered)
  const featured = groups[0] ?? null
  const rest = groups.slice(1)

  return (
    <div className={css.shell}>
      <header className={css.header}>
        <div className={css.headerInner}>
          <a href="/showcase" className={css.brand}>
            <Logo />
            <span className={css.tag}>公开作品展</span>
          </a>
          <a href="/studio" className={css.loginLink}>
            作者工作台
          </a>
        </div>
      </header>

      <main className={css.main}>
        <section className={css.hero}>
          <h1>墨格 · InkGrid 展厅</h1>
          <p>仅展示作者明确设为「公开」且已上架的作品。所有草稿与未公开章节始终保留在作者本机。</p>
          <nav className={css.filters} aria-label="筛选公开作品">
            <a href="/showcase" aria-current={!mode && !topic ? 'page' : undefined}>
              全部公开
            </a>
            <a href="/showcase?mode=single" aria-current={mode === 'single' ? 'page' : undefined}>
              短篇单篇
            </a>
            <a href="/showcase?mode=serial" aria-current={mode === 'serial' ? 'page' : undefined}>
              长篇连载
            </a>
            {topics.map((t) => (
              <a
                key={t}
                href={`/showcase?topic=${encodeURIComponent(t)}`}
                aria-current={topic === t ? 'page' : undefined}
              >
                {t}
              </a>
            ))}
          </nav>
        </section>

        {groups.length === 0 ? (
          <div className={css.empty}>
            <strong>当前还没有公开作品</strong>
            <p>在本地工作台完成上架并将可见性设为「公开」后，作品才会出现在这里。</p>
          </div>
        ) : (
          <>
            {featured && (
              <article className={css.featured}>
                <a href={`/showcase/${featured.firstChapter.id}`} className={css.featCover}>
                  <img
                    src={`/api/showcase/media/${featured.latestChapter.id}?page=1`}
                    alt={featured.workTitle}
                  />
                  <em>精选{featured.mode === 'serial' ? '连载' : '单篇'}</em>
                </a>
                <div className={css.featBody}>
                  <small>
                    {featured.mode === 'serial'
                      ? `连载 · 已公开 ${featured.episodeCount} 话 · 更新至第 ${featured.latestChapter.number} 话`
                      : `单篇 · ${featured.latestChapter.pageCount} ${featured.latestChapter.unit}`}
                    {' · '}
                    {featured.topics.join(' / ') || '漫画'}
                  </small>
                  <h2>{featured.workTitle}</h2>
                  <time>
                    更新于{' '}
                    {new Date(featured.latestChapter.updatedAt).toLocaleDateString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                    })}
                  </time>
                  <div className={css.featActions}>
                    <a href={`/showcase/${featured.firstChapter.id}`} className={css.readCta}>
                      {featured.mode === 'serial' ? '从头阅读 →' : '开始阅读 →'}
                    </a>
                    {featured.mode === 'serial' && featured.episodeCount > 1 && (
                      <a href={`/showcase/${featured.latestChapter.id}`} className={css.secCta}>
                        读最新第 {featured.latestChapter.number} 话
                      </a>
                    )}
                  </div>
                </div>
              </article>
            )}

            {rest.length > 0 && (
              <div className={css.grid}>
                {rest.map((g) => (
                  <article key={`${g.mode}-${g.firstChapter.id}`} className={css.card}>
                    <a href={`/showcase/${g.firstChapter.id}`} className={css.cover}>
                      <img src={`/api/showcase/media/${g.latestChapter.id}?page=1`} alt={g.workTitle} />
                      <span>
                        {g.mode === 'serial'
                          ? `连载 · ${g.episodeCount} 话`
                          : `单篇 · ${g.latestChapter.pageCount} ${g.latestChapter.unit}`}
                      </span>
                    </a>
                    <div className={css.body}>
                      <small>
                        {g.topics.join(' / ') || '漫画'}
                        {g.mode === 'serial'
                          ? ` · 更新至第 ${g.latestChapter.number} 话`
                          : ` · ${g.latestChapter.pageCount} ${g.latestChapter.unit}`}
                      </small>
                      <h2>
                        <a href={`/showcase/${g.firstChapter.id}`}>{g.workTitle}</a>
                      </h2>
                      <time>
                        {new Date(g.latestChapter.updatedAt).toLocaleDateString('zh-CN', {
                          timeZone: 'Asia/Shanghai',
                        })}
                      </time>
                      {g.mode === 'serial' && (
                        <div className={css.epChips}>
                          {g.chapters.slice(-3).map((ep) => (
                            <a key={ep.id} href={`/showcase/${ep.id}`}>
                              第 {ep.number} 话
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}

        <footer className={css.legend}>
          <span>可见性分级：</span>
          <em>私密 private · 仅本机</em>
          <em>凭链接 unlisted · 可分享</em>
          <em className={css.pubTag}>公开 public · 展厅可见</em>
        </footer>
      </main>
    </div>
  )
}
