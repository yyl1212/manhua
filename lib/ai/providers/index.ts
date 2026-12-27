import { AiFailure } from '../types'
import { inspectDrawing } from './draw-things'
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

export async function inspectProviders() {
  const [storyboard, image] = await Promise.all([reason(inspectLM), reason(inspectDrawing)])
  return { storyboard, image }
}
