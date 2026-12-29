import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import css from './WorkspaceTopbar.module.css'

export type TopbarNavItem = {
  href: string
  label: string
  active?: boolean
}

export default function WorkspaceTopbar({
  backHref = '/studio',
  backTitle = '返回作品列表',
  crumb,
  navItems,
  leftExtra,
  right,
}: {
  backHref?: string
  backTitle?: string
  crumb: string
  navItems?: TopbarNavItem[]
  leftExtra?: ReactNode
  right?: ReactNode
}) {
  return (
    <header className={css.topbar}>
      <div className={css.brandGroup}>
        <a href={backHref} className={css.backBtn} title={backTitle} aria-label={backTitle}>
          <ArrowLeft size={16} />
        </a>
        <span className={css.seal} aria-hidden="true">
          格
        </span>
        <div className={css.brandName}>
          <strong>墨格</strong>
          <small>INKGRID</small>
        </div>
        <i className={css.vLine} aria-hidden="true" />
        <span className={css.crumb}>{crumb}</span>
        {leftExtra}
      </div>

      {navItems && navItems.length > 0 && (
        <nav className={css.topNav} aria-label="工作区切换">
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              aria-current={item.active ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
      )}

      {right && <div className={css.topRight}>{right}</div>}
    </header>
  )
}
