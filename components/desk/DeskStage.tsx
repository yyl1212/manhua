'use client'

import { Check, Eye, Layers, LoaderCircle, Save, Sparkles, X } from 'lucide-react'
import { modelLabel } from '@/lib/ai/quick-fix'
import type { AiJob, CastIssue, PanelSpec, Profile } from '@/lib/ai/types'
import { imageSizes } from '@/lib/layout'
import type { Chapter, Panel } from '@/lib/types'
import { resultUrl } from '@/components/ai/ImageCandidates'
import css from './StudioDesk.module.css'

const beatNames = ['起', '承', '转', '合']

export const castIssueText: Record<CastIssue, string> = {
  duplicate: '角色重复',
  missing: '角色缺失',
  mixed: '特征混淆',
  deformed: '肢体异常',
  appearance: '外形不符',
  expression: '表情不符',
  action: '动作不符',
  props: '道具不符',
}

export default function DeskStage({
  chapter,
  panel,
  spec,
  index,
  stageImage,
  refActors,
  prevAnchorImage,
  reference,
  dragOverRef,
  showDialogue,
  showCropMarks,
  showHotspot,
  flashCompare,
  displayIssue,
  activeJob,
  readyCandidates,
  selectedCandidate,
  stageStep,
  error,
  notice,
  chapterDirty,
  busy,
  onClearToast,
  onDragOverRef,
  onDropRef,
  onResetRef,
  onToggleFlash,
  onToggleDialogue,
  onToggleCropMarks,
  onToggleHotspot,
  onSelectCandidate,
  onAdopt,
  onPatchPanel,
  onSaveChapter,
}: {
  chapter: Chapter
  panel: Panel
  spec?: PanelSpec
  index: number
  stageImage: string | null
  refActors: Profile[]
  prevAnchorImage: string | null
  reference: string | null
  dragOverRef: boolean
  showDialogue: boolean
  showCropMarks: boolean
  showHotspot: boolean
  flashCompare: boolean
  displayIssue?: CastIssue
  activeJob?: AiJob
  readyCandidates: AiJob[]
  selectedCandidate: AiJob | null
  stageStep: number
  error: string
  notice: string
  chapterDirty: boolean
  busy: string
  onClearToast: () => void
  onDragOverRef: (over: boolean) => void
  onDropRef: (url: string) => void
  onResetRef: () => void
  onToggleFlash: () => void
  onToggleDialogue: () => void
  onToggleCropMarks: () => void
  onToggleHotspot: () => void
  onSelectCandidate: (jobId: string) => void
  onAdopt: (job: AiJob) => void
  onPatchPanel: (patch: Partial<Pick<Panel, 'description' | 'dialogue'>>) => void
  onSaveChapter: () => void
}) {
  return (
    <main className={css.desk}>
      <div className={css.deskTop}>
        <div className={css.floatPill}>
          <strong className={css.hotText}>
            {chapter.panels.length === 4 ? beatNames[index] : `#${index + 1}`}
          </strong>
          <span>· {String(index + 1).padStart(2, '0')}</span>
          <small>{spec ? imageSizes[spec.ratio].join('×') : ''}</small>
        </div>
        <div className={css.floatPill}>
          <button type="button" className={css.pillBtn} onClick={onToggleFlash}>
            <Eye size={13} />
            {flashCompare ? '正在看原图' : '对比原图'}
          </button>
          <i className={css.pDivider} />
          <a href={`/studio/episodes/${chapter.id}/refine?panel=${panel.id}`} className={css.pillLink}>
            局部精修
          </a>
        </div>
      </div>

      {(error || notice) && (
        <div className={error ? css.toastErr : css.toastOk} role="status">
          <span>{error || notice}</span>
          <button type="button" onClick={onClearToast} aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      <div className={css.stageWrap}>
        <div
          className={dragOverRef ? css.refCardOver : css.refCard}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('text/inkgrid-ref')) {
              e.preventDefault()
              onDragOverRef(true)
            }
          }}
          onDragLeave={() => onDragOverRef(false)}
          onDrop={(e) => {
            e.preventDefault()
            onDragOverRef(false)
            const url = e.dataTransfer.getData('text/inkgrid-ref')
            if (url) onDropRef(url)
          }}
        >
          <div className={css.refHead}>
            <span>参考源</span>
            {reference && (
              <button type="button" onClick={onResetRef}>
                × 重置
              </button>
            )}
          </div>
          <div className={css.refThumbs}>
            <div className={css.refBox} title={refActors[0]?.name || '未选角'}>
              {refActors[0]?.image ? (
                <img src={refActors[0].image} alt={refActors[0].name} />
              ) : (
                <span>{refActors[0] ? refActors[0].name.slice(0, 2) : '未选角'}</span>
              )}
            </div>
            <em>+</em>
            <div
              className={css.refBox}
              title={reference ? '自定义参考' : refActors[1]?.name || (prevAnchorImage ? '上一镜' : '空')}
            >
              {reference ? (
                <img src={reference} alt="自定义参考" />
              ) : refActors[1]?.image ? (
                <img src={refActors[1].image} alt={refActors[1].name} />
              ) : prevAnchorImage ? (
                <img src={prevAnchorImage} alt="上一镜" />
              ) : (
                <span>{refActors[1] ? refActors[1].name.slice(0, 2) : '空'}</span>
              )}
            </div>
          </div>
          <small>拖入左栏画格可替换</small>
        </div>

        <div className={css.sheetOuter}>
          {showCropMarks && (
            <>
              <i className={`${css.crop} ${css.cropTL}`} />
              <i className={`${css.crop} ${css.cropTR}`} />
              <i className={`${css.crop} ${css.cropBL}`} />
              <i className={`${css.crop} ${css.cropBR}`} />
            </>
          )}
          <div className={css.paper}>
            <div className={css.art}>
              {stageImage ? (
                <img src={stageImage} alt={panel.description || `第 ${index + 1} 格`} />
              ) : (
                <div className={css.artBlank}>
                  <Sparkles size={28} strokeWidth={1.3} />
                  <strong>尚未绘制本帧</strong>
                  <span>在右侧选好画风与模型后点击「生成本格」</span>
                </div>
              )}
              {showDialogue && panel.dialogue.trim() && (
                <div className={css.dialogueOverlay}>{panel.dialogue}</div>
              )}
              {showHotspot && displayIssue && !selectedCandidate?.applied && (
                <div className={css.hotspotBadge}>疑似：{castIssueText[displayIssue]}</div>
              )}
              {flashCompare && <div className={css.flashBadge}>对比：原图 / 前格</div>}
            </div>

            <div className={css.pipeBar} aria-label="生成进度">
              <span className={stageStep >= 1 ? css.pipeDone : undefined}>① 提示</span>
              <i>→</i>
              <span className={activeJob ? css.pipeNow : stageStep >= 2 ? css.pipeDone : undefined}>
                {activeJob ? (
                  <>
                    <LoaderCircle size={10} className="spin" /> 绘图中
                  </>
                ) : (
                  '② 绘图'
                )}
              </span>
              <i>→</i>
              <span className={stageStep >= 3 ? css.pipeDone : undefined}>③ 复核</span>
              <i>→</i>
              <span className={stageStep === 3 ? css.pipeHot : stageStep === 4 ? css.pipeDone : undefined}>
                {stageStep === 4 ? '④ 已采纳 ✓' : stageStep === 3 ? '④ 待采纳' : '④ 采纳'}
              </span>
            </div>
          </div>
        </div>

        <div className={css.layerBox}>
          <span className={css.layerTitle}>
            <Layers size={12} /> 画布图层
          </span>
          <button type="button" aria-pressed={showDialogue} onClick={onToggleDialogue}>
            <i /> 对白气泡 <em>{showDialogue ? '开' : '关'}</em>
          </button>
          <button type="button" aria-pressed={showCropMarks} onClick={onToggleCropMarks}>
            <i /> 裁切线 <em>{showCropMarks ? '开' : '关'}</em>
          </button>
          <button type="button" aria-pressed={showHotspot} onClick={onToggleHotspot}>
            <i /> 复核热区 <em>{showHotspot ? '开' : '关'}</em>
          </button>
        </div>
      </div>

      {/* Inline caption & dialogue editor */}
      <div className={css.inlineCopy}>
        <label className={css.inlineField}>
          <span>画面描述</span>
          <input
            value={panel.description}
            maxLength={1000}
            placeholder="填写本格动作、神态、构图…"
            onChange={(e) => onPatchPanel({ description: e.target.value })}
          />
        </label>
        <label className={css.inlineField}>
          <span>对白</span>
          <input
            value={panel.dialogue}
            maxLength={256}
            placeholder="填写本格台词（可选）"
            onChange={(e) => onPatchPanel({ dialogue: e.target.value })}
          />
        </label>
        {chapterDirty && (
          <button
            type="button"
            className={css.inlineSave}
            disabled={Boolean(busy)}
            onClick={onSaveChapter}
          >
            <Save size={12} /> 保存文案
          </button>
        )}
      </div>

      <div className={css.slateMeta}>
        <span>{spec?.shot || '未定景别'}</span>
        <i>·</i>
        <span>{spec?.ratio ?? '1:1'}</span>
        <i>·</i>
        <span>{spec?.continuity || '无连续性备注'}</span>
        {selectedCandidate?.seed != null && (
          <>
            <i>·</i>
            <span>Seed {selectedCandidate.seed}</span>
          </>
        )}
      </div>

      <div className={css.dock}>
        <div className={css.dockHead}>
          <strong>候选胶片 · {readyCandidates.length} 张</strong>
          <small>1–4 切换 · 按住 Space 闪切对比 · Enter 采纳</small>
        </div>
        <div className={css.dockRow}>
          {readyCandidates.length === 0 ? (
            <div className={css.dockEmpty}>还没有本帧候选图，点击右下方「生成本格」开始。</div>
          ) : (
            readyCandidates.map((j, i) => {
              const active = selectedCandidate?.id === j.id
              const label = ['A', 'B', 'C', 'D'][i] ?? String(i + 1)
              return (
                <button
                  key={j.id}
                  type="button"
                  className={active ? css.candActive : css.cand}
                  onClick={() => onSelectCandidate(j.id)}
                >
                  <img src={resultUrl(j)} alt={`候选 ${label}`} />
                  <em className={active ? css.candKeyOn : css.candKey}>{label}</em>
                  <span className={j.castIssue ? css.candWarn : css.candOk}>
                    {j.applied
                      ? '已采纳'
                      : j.castIssue
                        ? castIssueText[j.castIssue]
                        : j.castCheck === 'ok'
                          ? '复核通过'
                          : modelLabel(j.modelId)}
                  </span>
                </button>
              )
            })
          )}
          {selectedCandidate && !selectedCandidate.applied && (
            <button
              type="button"
              className={css.adoptBtn}
              disabled={Boolean(busy)}
              onClick={() => onAdopt(selectedCandidate)}
            >
              <Check size={14} />
              采纳候选
            </button>
          )}
        </div>
      </div>
    </main>
  )
}
