import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, LoaderCircle, RefreshCw, Sparkles, StopCircle } from 'lucide-react'
import type { AutoState } from '@/lib/ai/auto-types'
import { api, problem } from './activity'
import css from '../ChapterEditor.module.css'

export const runsUrl = '/api/ai/runs'

export function useAutoRun(id: string, revision: number, enabled: boolean) {
  const [state, setState] = useState<AutoState>()
  const [issue, setIssue] = useState('')
  const [stopping, setStopping] = useState(false)
  const [checkCast, setCheckCast] = useState(false)
  const sequence = useRef(0)
  const running = state?.run?.status === 'running'

  function accept(result: AutoState) {
    // 开始和停止的响应优先于未返回的旧轮询。
    ++sequence.current
    setState(result)
    setIssue('')
  }

  const refresh = useCallback(async () => {
    const ticket = ++sequence.current
    try {
      const result = await api<AutoState>(runsUrl + '?chapterId=' + id + '&since=' + revision)
      if (ticket === sequence.current) {
        setState(result)
        setIssue('')
      }
    } catch (error) {
      if (ticket === sequence.current) setIssue(problem(error))
    }
  }, [id, revision])

  // 重开或切回标签页时找回后台进度。闲置或隐藏时无需轮询。
  useEffect(() => {
    if (!enabled || stopping) return
    let done = false
    let timer: ReturnType<typeof setTimeout>
    const sync = async () => {
      clearTimeout(timer)
      if (document.hidden) return
      await refresh()
      if (!done && running) timer = setTimeout(sync, 2000)
    }
    void sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      done = true
      ++sequence.current
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
    }
  }, [enabled, running, refresh, stopping])

  async function stop() {
    if (!state?.run || !running || stopping) return
    setStopping(true)
    try {
      accept(await api<AutoState>(runsUrl, { id: state.run.id }, 'DELETE'))
    } catch (error) {
      setIssue(problem(error))
    } finally {
      setStopping(false)
    }
  }

  return { state, running, accept, stop, stopping, issue, refresh, cast: { checkCast, setCheckCast } }
}

export type CastOption = ReturnType<typeof useAutoRun>['cast']

export function CastReviewOption({ cast, disabled }: { cast: CastOption; disabled: boolean }) {
  const hint = useId()
  return (
    <div className={css.castReview}>
      <label>
        <input
          type="checkbox"
          disabled={disabled}
          checked={cast.checkCast}
          onChange={(event) => cast.setCheckCast(event.target.checked)}
          aria-describedby={hint}
        />
        本机复核角色
      </label>
      <small id={hint}>
        {cast.checkCast
          ? '本机 LM Studio 结合分镜比对定稿和新图的缩略图，核对角色局部特征、表情、动作和道具。明显不符时每格最多重画一次，视觉模型不可用时跳过。'
          : '自动绘制会精简提示词。勾选后可用本机视觉模型检查角色。'}
      </small>
    </div>
  )
}

type Props = {
  auto: ReturnType<typeof useAutoRun>
  revision: number
  missing: number
  disabled: boolean
  onFill: () => void
}

export function AutoRunBar({ auto, revision, missing, disabled, onFill }: Props) {
  const { running, issue, stopping } = auto
  const run = auto.state?.run
  const recent = run && (running || (run.revision === revision && (run.status !== 'ready' || !missing)))
  if (!missing && !recent && !issue) return null

  const phase =
    run?.phase === 'storyboard'
      ? '正在分析角色和分镜'
      : run?.phase === 'character'
        ? '正在绘制第 ' + run.position + ' 位角色的定稿'
        : '正在绘制第 ' + run?.position + ' 格'
  const title = running
    ? phase
    : recent
      ? { ready: '漫画已生成', failed: '生成中断', canceled: '已停止生成', running: phase }[run.status]
      : '还有 ' + missing + ' 格待配图'
  const detail =
    issue ||
    (recent && run.error) ||
    (running
      ? '可关闭网页，画面会逐格存入本机草稿。'
      : recent && run.status === 'ready'
        ? '请预览草稿，核对人物和对白后再上架。'
        : recent && run.status === 'canceled'
          ? '已保留完成的画面。'
          : '补图保留已有画面。整话尚未关联人物时，先识别出场角色。')

  return (
    <section className={css.autoRun}>
      <div role="status" aria-label="漫画生成进度">
        <strong>
          {running ? (
            <LoaderCircle className="spin" />
          ) : recent && run.status === 'ready' ? (
            <Check />
          ) : (
            <Sparkles />
          )}
          {title}
          {recent && (
            <small>
              {run.done} / {run.total} 格
            </small>
          )}
        </strong>
        <span>{detail}</span>
        {issue.includes('登录') && (
          <a href="/login" target="_blank" rel="noopener">
            重新登录
          </a>
        )}
        {running && run && <progress aria-label="已生成画格" value={run.done} max={run.total || 1} />}
      </div>
      {!running && missing > 0 && <CastReviewOption cast={auto.cast} disabled={disabled} />}
      {issue && (
        <button className={css.button} onClick={auto.refresh}>
          <RefreshCw />
          刷新进度
        </button>
      )}
      {running ? (
        <button className={css.button} disabled={stopping} onClick={auto.stop}>
          <StopCircle />
          {stopping ? '正在停止' : '停止生成'}
        </button>
      ) : (
        missing > 0 && (
          <button className={css.aiButton} disabled={disabled} onClick={onFill}>
            <Sparkles />
            补齐空白画格
          </button>
        )
      )}
    </section>
  )
}
