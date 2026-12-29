import type { AiSettings, Profile } from './types'

export function mergeProfiles(existing: Profile[], incoming: Profile[], limit = 12): Profile[] {
  const map = new Map<string, Profile>(existing.map((p) => [p.id, p]))
  for (const item of incoming) {
    if (map.has(item.id) || map.size < limit) {
      map.set(item.id, item)
    }
  }
  return [...map.values()].slice(0, limit)
}

export function mergeBibleIntoSettings(
  current: AiSettings,
  imported: { characters: Profile[]; scenes: Profile[]; propNotes: string },
): AiSettings {
  const characters = mergeProfiles(current.characters, imported.characters, 12)
  const scenes = mergeProfiles(current.scenes, imported.scenes, 12)
  let style = current.style
  const note = imported.propNotes.trim()
  if (note && !style.includes(note)) {
    const addition = `常驻道具：${note}`
    const candidate = style.trim() ? `${style.trim()}\n${addition}` : addition
    if (candidate.length <= 500) style = candidate
  }
  return { ...current, characters, scenes, style }
}
