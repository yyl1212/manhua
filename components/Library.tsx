'use client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  BookOpen,
  Coffee,
  Feather,
  FilePenLine,
  Film,
  Lightbulb,
  Plus,
  Search,
  X,
  BookMarked,
  PencilLine,
  FileImage,
  Download,
  Check,
  UsersRound,
  LayoutGrid,
  ListTree,
} from 'lucide-react'
import type { Summary } from '@/lib/summary'

const templates = {
  explain: {
    label: '知识科普',
    info: '从一个问题开始',
    hint: '想解答什么问题？写下例子、原理和结论。',
    icon: Lightbulb,
    topics: ['知识'],
  },
  daily: {
    label: '生活四格',
    info: '记录日常的趣事',
    hint: '试试用四句话写下日常、意外、反应和结尾。',
    icon: Coffee,
    topics: ['生活'],
  },
  drama: {
    label: '剧情连载',
    info: '展开一个长故事',
    hint: '主角是谁？这一话发生了什么，又留下什么悬念？',
    icon: Film,
    topics: ['故事'],
  },
  free: {
    label: '自由创作',
    info: '从空白分镜开始',
    hint: '输入故事，每行或每句拆为一格。也可以留空，稍后编排。',
    icon: Feather,
    topics: [],
  },
}
type Template = keyof typeof templates
const options = Object.keys(templates) as Template[]
type Create = { template: Template; parent?: Summary }

function NewWork({ start, close }: { start: Create; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [template, setTemplate] = useState(start.template)
  const [topics, setTopics] = useState<string[]>(templates[start.template].topics)
  const [custom, setCustom] = useState('')
  const [serial, setSerial] = useState(start.template === 'drama')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { parent } = start
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  function toggle(t: string) {
    setTopics(topics.includes(t) ? topics.filter((i) => i !== t) : [...topics, t])
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      const result = await fetch(parent ? '/api/chapters' : '/api/works', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: data.get('title'),
          story: data.get('story'),
          template,
          workId: parent?.workId,
          mode: serial ? 'serial' : 'single',
          topics: custom.trim() ? [...topics, custom.trim()] : topics,
        }),
      })
      if (result.status === 401) throw Error('登录过期，请在新窗口登录后再次提交。')
      const value = await result.json()
      if (!result.ok) throw Error(value.error)
      location.assign('/studio/episodes/' + value.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败')
      setBusy(false)
    }
  }
  return (
    <dialog ref={dialog} className="new-work" aria-labelledby="create-title" onCancel={close}>
      <form onSubmit={create}>
        <div className="row space">
          <h2 id="create-title">{parent ? '为《' + parent.workTitle + '》新增一话' : '新建作品'}</h2>
          <button className="icon-btn" aria-label="关闭" type="button" onClick={close}>
            <X />
          </button>
        </div>
        <label htmlFor="work-name">{parent ? '章节名称' : '作品名称'}</label>
        <input
          id="work-name"
          type="text"
          required
          autoFocus
          name="title"
          maxLength={80}
          placeholder={parent ? '为新章节起名' : '给你的漫画取个名字'}
        />
        <fieldset>
          <legend>创作模板</legend>
          <div className="choice-row">
            {options.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={template === key}
                onClick={() => {
                  setTemplate(key)
                  if (!parent) {
                    setTopics(templates[key].topics)
                    setSerial(key === 'drama')
                  }
                }}
              >
                {templates[key].label}
              </button>
            ))}
          </div>
        </fieldset>
        {!parent && (
          <>
            <fieldset>
              <legend>
                题材 <small>可多选</small>
              </legend>
              <div className="choice-row">
                {['知识', '生活', '故事'].map((t) => (
                  <button key={t} aria-pressed={topics.includes(t)} type="button" onClick={() => toggle(t)}>
                    {topics.includes(t) && <Check size={13} />}
                    {t}
                  </button>
                ))}
                <input
                  aria-label="自定义题材"
                  placeholder="其他题材"
                  maxLength={20}
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                />
              </div>
            </fieldset>
            <fieldset>
              <legend>更新方式</legend>
              <div className="choice-row">
                <button type="button" aria-pressed={!serial} onClick={() => setSerial(false)}>
                  单篇
                </button>
                <button type="button" aria-pressed={serial} onClick={() => setSerial(true)}>
                  连载
                </button>
              </div>
            </fieldset>
          </>
        )}
        <label htmlFor="story">
          故事内容 <small>选填 · 在本机按句拆分</small>
        </label>
        <textarea
          name="story"
          maxLength={10000}
          placeholder={templates[template].hint}
          id="story"
          rows={4}
        />
        {error && (
          <p role="alert" className="form-error">
            {error}
            {error.includes('登录过期') && (
              <a href="/login" target="_blank" rel="noopener">
                <u>重新登录</u>
              </a>
            )}
          </p>
        )}
        <div className="row end">
          <button type="button" className="muted-btn" onClick={close}>
            取消
          </button>
          <button className="action" disabled={busy}>
            开始创作 <ArrowRight />
          </button>
        </div>
      </form>
    </dialog>
  )
}

function Card({
  chapters,
  edit,
  add,
}: {
  chapters: Summary[]
  edit: boolean
  add: (start: Create) => void
}) {
  const [first] = chapters
  const url = (c: Summary) => (edit ? `/studio/episodes/${c.id}/desk` : '/read/' + c.id)
  const serial = first.mode === 'serial'
  const byNumber = [...chapters].sort((a, b) => a.number - b.number)
  const title = serial ? first.workTitle : first.title
  const cover = edit ? first.cover : '/media/' + first.publicationId + '/1'
  return (
    <article className="work">
      <div className="work-info">
        <a href={url(first)} className="cover" aria-label={'打开' + title}>
          {cover ? <img src={cover} alt="" /> : <FileImage size={36} strokeWidth={1.3} />}
        </a>
        <div className="work-copy">
          <div className="row metadata">
            <span>{serial ? '连载 · ' + chapters.length + ' 话' : '单篇 · ' + first.count + ' 格'}</span>
            {edit && (
              <span className={first.publicationId ? 'live' : 'draft'}>
                {first.publicationId ? '已上架' : '草稿'}
              </span>
            )}
          </div>
          <h3>
            <a href={url(first)}>{title}</a>
          </h3>
          <p className="small-info">
            {first.topics.join(' / ') || templates[first.template].label}　·　
            {new Date(first.updatedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}
          </p>
          <div className="work-actions">
            <div className="work-actions-main">
              <a className="dark-btn" href={url(first)}>
                {edit ? (
                  <>
                    <PencilLine />
                    继续创作
                  </>
                ) : (
                  <>
                    <BookOpen />
                    阅读
                  </>
                )}
              </a>
              {edit && (
                <a className="muted-btn" href={'/studio/episodes/' + first.id}>
                  <LayoutGrid />
                  分镜编辑
                </a>
              )}
              {!edit && first.publicationId && !serial && (
                <a
                  href={'/api/chapters/' + first.id + '/export'}
                  className="muted-btn"
                  title="下载公众号素材包"
                >
                  <Download />
                  导出 ZIP
                </a>
              )}
            </div>
            {edit && (
              <div className="work-actions-sub">
                <a className="sub-link" href={'/studio/works/' + first.workId + '/bible'}>
                  <UsersRound />
                  设定集
                </a>
                <a className="sub-link" href={'/studio/works/' + first.workId + '/outline'}>
                  <ListTree />
                  大纲
                </a>
                {serial && (
                  <button
                    type="button"
                    className="sub-link"
                    onClick={() => add({ template: first.template, parent: first })}
                  >
                    <Plus />
                    新增一话
                  </button>
                )}
                {first.publicationId && !serial && (
                  <a
                    href={'/api/chapters/' + first.id + '/export'}
                    className="sub-link"
                    title="下载公众号素材包"
                  >
                    <Download />
                    导出 ZIP
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {serial && (
        <div className="chapter-links">
          {byNumber.map((c) => (
            <a key={c.id} href={url(c)}>
              第 {c.number} 话　{c.title}
              <ArrowRight size={15} />
            </a>
          ))}
        </div>
      )}
    </article>
  )
}

export default function Library({ edit, chapters }: { edit: boolean; chapters: Summary[] }) {
  const [start, setStart] = useState<Create | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const all = [...new Set(chapters.flatMap((c) => c.topics))]
  const works = new Map<string, Summary[]>()
  for (const chapter of chapters) {
    const group = works.get(chapter.workId)
    if (group) group.push(chapter)
    else works.set(chapter.workId, [chapter])
  }
  const visible = Array.from(works.values()).filter(
    (group) =>
      (!filter || group[0].topics.includes(filter)) &&
      group.some((c) =>
        (c.mode === 'serial' ? c.title + ' ' + c.workTitle : c.title).includes(search.trim()),
      ),
  )
  return (
    <main className="library">
      <div className="row space lib-title">
        <div>
          <h1>{edit ? '创作工作台' : '我的书架'}</h1>
          <p>{edit ? '从新故事开始，或继续上次的创作。' : '仅自己可见的漫画收藏。'}</p>
        </div>
        {edit ? (
          <button className="action" onClick={() => setStart({ template: 'free' })}>
            <Plus />
            新建作品
          </button>
        ) : (
          <a className="muted-btn" href="/studio">
            <FilePenLine />
            管理作品
          </a>
        )}
      </div>
      {edit && (
        <section aria-label="快捷创作" className="starters">
          {options.map((k) => {
            const { icon: Icon, label, info } = templates[k]
            return (
              <button onClick={() => setStart({ template: k })} key={k} className={k}>
                <span>
                  <Icon />
                </span>
                <div>
                  <strong>{label}</strong>
                  <small>{info}</small>
                </div>
                <ArrowRight />
              </button>
            )
          })}
        </section>
      )}
      <div className="row space lib-toolbar">
        <h2>
          {edit ? '我的作品' : '已上架'} <span>{works.size}</span>
        </h2>
        <div className="row lib-filters">
          <div className="search">
            <Search size={16} />
            <input
              type="search"
              placeholder="搜索作品或章节"
              aria-label="搜索作品或章节"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select aria-label="按题材筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">全部题材</option>
            {all.map((t) => (
              <option value={t} key={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>
      <section className="works">
        {visible.map((group) => (
          <Card key={group[0].workId} chapters={group} edit={edit} add={setStart} />
        ))}
        {!visible.length && (
          <div className="empty">
            <BookMarked />
            <p>
              {works.size
                ? '没有匹配的作品'
                : edit
                  ? '创建你的第一部作品吧。'
                  : '书架还是空的。请在工作台中上架一话漫画。'}
            </p>
          </div>
        )}
      </section>
      {start && <NewWork start={start} close={() => setStart(null)} />}
    </main>
  )
}
