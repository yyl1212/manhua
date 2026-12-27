import { useCallback, useEffect, useRef, useState } from 'react'
import { AiFailure, type AiJob, type AiStatus } from '@/lib/ai/types'

export function isActive(job: AiJob) {
  return ['queued', 'running', 'canceling'].includes(job.status)
}

export const stateText = {
  queued: '排队中',
  running: '生成中',
  ready: '已完成',
  canceling: '正在停止',
  canceled: '已取消',
  failed: '生成失败',
  interrupted: '任务中断',
}

export async function api<T>(url: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  const res = await fetch(url, {
    method,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    ...(body instanceof FormData
      ? { body }
      : body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (res.status === 401) throw new AiFailure('SESSION', '登录已过期。重新登录后请在本页重试。')
  const data = await res.json()
  if (!res.ok) throw new AiFailure(data.code, data.error || '暂时无法完成本次操作。', res.status)
  return data
}

export function problem(e: unknown) {
  return e instanceof AiFailure ? e.message : '本地连接中断，请确认工作台仍在运行后重试。'
}

export function useAiActivity(chapterId: string, open: boolean) {
  const [status, setStatus] = useState<AiStatus>()
  const [jobs, setJobs] = useState<AiJob[]>([])
  const [issue, setIssue] = useState('')
  const counter = useRef(0)
  const pending = useRef(new Map<string, string>())
  const refresh = useCallback(async () => {
    const id = ++counter.current
    try {
      const next = await api<AiStatus>('/api/ai/status')
      if (id !== counter.current) return
      setStatus(next)
      const entries = next.enabled ? await api<AiJob[]>('/api/ai/jobs?chapterId=' + chapterId) : []
      if (id !== counter.current) return
      setJobs(entries)
      setIssue('')
    } catch (e) {
      if (id === counter.current) setIssue(problem(e))
    }
  }, [chapterId])
  const poll = !issue && jobs.some(isActive)
  useEffect(() => {
    let done = false
    let timer: ReturnType<typeof setTimeout>
    async function sync() {
      clearTimeout(timer)
      if (document.hidden) return
      await refresh()
      if (!done && poll) timer = setTimeout(sync, 2000)
    }
    void sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      done = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
    }
  }, [open, poll, refresh])

  function remember(job: AiJob) {
    ++counter.current
    setJobs((all) => [job, ...all.filter((j) => j.id !== job.id)])
    setIssue('')
  }
  // 响应丢失时继续使用原操作键，避免刷新前重复生成或应用。
  async function send<T>(url: string, input: object) {
    const signature = JSON.stringify([url, input])
    const key = pending.current.get(signature) ?? crypto.randomUUID()
    pending.current.set(signature, key)
    try {
      const result = await api<T>(url, { ...input, key })
      pending.current.delete(signature)
      return result
    } catch (err) {
      if (err instanceof AiFailure && err.status < 500 && err.code !== 'SESSION')
        pending.current.delete(signature)
      throw err
    }
  }
  return { status, jobs, issue, refresh, remember, send }
}
