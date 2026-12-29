import { Sparkles } from 'lucide-react'
import { applyQuickFix, quickFixes } from '@/lib/ai/quick-fix'
import type { CastIssue } from '@/lib/ai/types'
import css from './Studio.module.css'

export default function QuickFixBar({
  highlight,
  instruction,
  onApply,
}: {
  highlight?: CastIssue
  instruction: string
  onApply: (next: string) => void
}) {
  return (
    <div className={css.quickFix} role="group" aria-label="一句式快捷修正">
      <span className={css.quickFixLabel}>
        <Sparkles aria-hidden="true" />
        快捷修正
      </span>
      <div className={css.quickFixPills}>
        {quickFixes.map((item) => {
          const flagged = item.issue === highlight
          const active = instruction.includes(item.instruction)
          return (
            <button
              key={item.issue}
              type="button"
              aria-pressed={active}
              className={flagged ? css.fixFlagged : active ? css.fixActive : css.fixPill}
              title={item.instruction}
              onClick={() => onApply(applyQuickFix(instruction, item))}
            >
              {flagged ? `↻ ${item.label}` : item.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
