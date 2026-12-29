import { listPublicWorks } from '@/lib/showcase'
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
  const works = all.filter((w) => {
    if (mode === 'single' && w.mode !== 'single') return false
    if (mode === 'serial' && w.mode !== 'serial') return false
    if (topic && !w.topics.includes(topic)) return false
    return true
  })
  const featured = works[0] ?? null
  const rest = works.slice(1)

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

        {works.length === 0 ? (
          <div className={css.empty}>
            <strong>当前还没有公开作品</strong>
            <p>在本地工作台完成上架并将可见性设为「公开」后，作品才会出现在这里。</p>
          </div>
        ) : (
          <>
            {featured && (
              <article className={css.featured}>
                <a href={`/showcase/${featured.id}`} className={css.featCover}>
                  <img
                    src={`/api/showcase/media/${featured.id}?page=1`}
                    alt={featured.title}
                  />
                  <em>精选{featured.mode === 'serial' ? '连载' : '单篇'}</em>
                </a>
                <div className={css.featBody}>
                  <small>
                    {featured.mode === 'serial' ? `第 ${featured.number} 话` : '单篇'} ·{' '}
                    {featured.topics.join(' / ') || '漫画'} · {featured.pageCount} {featured.unit}
                  </small>
                  <h2>
                    {featured.mode === 'serial'
                      ? `${featured.workTitle} · ${featured.title}`
                      : featured.title}
                  </h2>
                  <time>
                    更新于{' '}
                    {new Date(featured.updatedAt).toLocaleDateString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                    })}
                  </time>
                  <div className={css.featActions}>
                    <a href={`/showcase/${featured.id}`} className={css.readCta}>
                      开始阅读 →
                    </a>
                  </div>
                </div>
              </article>
            )}

            {rest.length > 0 && (
              <div className={css.grid}>
                {rest.map((work) => (
                  <a key={work.id} href={`/showcase/${work.id}`} className={css.card}>
                    <div className={css.cover}>
                      <img src={`/api/showcase/media/${work.id}?page=1`} alt={work.title} />
                      <span>{work.mode === 'serial' ? `第 ${work.number} 话` : '单篇'}</span>
                    </div>
                    <div className={css.body}>
                      <small>
                        {work.topics.join(' / ') || '漫画'} · {work.pageCount} {work.unit}
                      </small>
                      <h2>{work.mode === 'serial' ? `${work.workTitle} · ${work.title}` : work.title}</h2>
                      <time>
                        {new Date(work.updatedAt).toLocaleDateString('zh-CN', {
                          timeZone: 'Asia/Shanghai',
                        })}
                      </time>
                    </div>
                  </a>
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
