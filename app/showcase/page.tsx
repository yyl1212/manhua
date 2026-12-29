import { listPublicWorks } from '@/lib/showcase'
import Logo from '@/components/Logo'
import css from './Showcase.module.css'

export const dynamic = 'force-dynamic'

export default async function ShowcasePage() {
  const works = await listPublicWorks()

  return (
    <div className={css.shell}>
      <header className={css.header}>
        <div className={css.headerInner}>
          <a href="/showcase" className={css.brand}>
            <Logo />
            <span className={css.tag}>公开作品展</span>
          </a>
          <a href="/login" className={css.loginLink}>
            作者工作台
          </a>
        </div>
      </header>

      <main className={css.main}>
        <section className={css.hero}>
          <h1>墨格 · InkGrid 展厅</h1>
          <p>仅展示作者明确设为「公开」且已上架的作品。所有草稿与未公开章节始终保留在作者本机。</p>
        </section>

        {works.length === 0 ? (
          <div className={css.empty}>
            <strong>当前还没有公开作品</strong>
            <p>在本地工作台完成上架并将可见性设为「公开」后，作品才会出现在这里。</p>
          </div>
        ) : (
          <div className={css.grid}>
            {works.map((work) => (
              <article key={work.id} className={css.card}>
                <div className={css.cover}>
                  <span>{work.mode === 'serial' ? `第 ${work.number} 话` : '单篇'}</span>
                </div>
                <div className={css.body}>
                  <small>
                    {work.topics.join(' / ') || '漫画'} · {work.pageCount} 格
                  </small>
                  <h2>{work.mode === 'serial' ? `${work.workTitle} · ${work.title}` : work.title}</h2>
                  <time>
                    {new Date(work.updatedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}
                  </time>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}
