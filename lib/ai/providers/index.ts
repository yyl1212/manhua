import { imageModels, type ImageModelId } from '../models'
import { AiFailure } from '../types'
import { inspectModel } from './draw-things'
import { inspectLM } from './lm-studio'

export { generateImage } from './draw-things'
export { generateStory } from './lm-studio'

async function reason(check: () => Promise<unknown>): Promise<string | null> {
  try {
    await check()
    return null
  } catch (e) {
    return e instanceof AiFailure ? e.message : '暂时无法确认本机模型状态'
  }
}

export async function inspectProviders(): Promise<{
  storyboard: string | null
  image: string | null
  models?: Partial<Record<ImageModelId, string | null>>
}> {
  const modelIds = Object.keys(imageModels) as ImageModelId[]
  const [storyboard, ...modelResults] = await Promise.all([
    reason(inspectLM),
    ...modelIds.map((id) => reason(() => inspectModel(id))),
  ])
  const models: Partial<Record<ImageModelId, string | null>> = {}
  modelIds.forEach((id, i) => {
    models[id] = modelResults[i]
  })
  return { storyboard, image: models.flux4b ?? null, models }
}
