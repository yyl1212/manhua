import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createChapter, createWork, getChapter, lockChapter, saveChapter } from '../lib/comics'
import { pool } from '../lib/db'
import { migrate, transaction } from '../lib/ai/db'
import {
  defaultStyle,
  getSettings,
  loadSettings,
  saveSettings,
  saveWorld,
  updateDraft,
} from '../lib/ai/settings'

test('画风编号与作者说明分别保存到连载设定', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const schema = 'art_' + randomUUID().replaceAll('-', '')
  url.searchParams.set('options', '-c search_path=' + schema)
  process.env.DATABASE_URL = url.toString()
  const db = pool()
  await db.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
  })
  await migrate()
  const first = await createWork({
    title: '雨后',
    template: 'daily',
    mode: 'serial',
    topics: [],
    story: '小梨收起红伞。',
  })
  const { id } = first
  const chapter = await saveChapter(id, {
    ...first,
    panels: [{ ...first.panels[0], image: '/api/images/star-1' }],
  })
  const initial = await getSettings(id)
  assert.equal(initial.style, defaultStyle)
  assert.ok(!Object.hasOwn(initial, 'artStyle'))
  const actor = { id: randomUUID(), name: '小梨', description: '黑色短发', image: '/api/images/star-2' }
  const style = '背光的黄昏，红伞始终由小梨左手握住。'
  const legacy = { ...initial, characters: [actor], style }
  const old = await saveSettings(id, { revision: chapter.revision, settings: legacy })
  assert.deepEqual(old.settings, legacy)

  await t.test('拒绝无效编号，不更新修订或设定版本', async () => {
    for (const artStyle of [null, '', 'unknown', 'constructor', ' live ', false, {}]) {
      await assert.rejects(
        saveSettings(id, { revision: old.chapter.revision, settings: { ...legacy, artStyle } }),
        { code: 'INVALID_INPUT' },
      )
    }
    assert.equal((await getChapter(id))?.revision, old.chapter.revision)
    assert.deepEqual(await getSettings(id), legacy)
  })

  const live = await saveSettings(id, {
    revision: old.chapter.revision,
    settings: { ...legacy, artStyle: 'live' },
  })
  assert.equal(live.settings.artStyle, 'live')
  assert.equal(live.settings.style, style)
  assert.deepEqual(live.settings.characters, [actor])
  assert.deepEqual(live.chapter.panels, chapter.panels)
  assert.equal(live.settings.library.length, 1)
  assert.ok(!Object.hasOwn(live.settings.library[0], 'artStyle'))

  // 旧客户端未提交编号，修改前情时保持原画风，也不新建设定版本。
  const kept = await saveSettings(id, {
    revision: live.chapter.revision,
    settings: { ...legacy, previous: '前一晚下雨。' },
  })
  assert.equal(kept.settings.artStyle, 'live')
  assert.deepEqual(kept.settings.library, live.settings.library)

  // 角色定稿采纳走独立的设定保存路径。
  const portrait = await transaction(async (client) => {
    const locked = await lockChapter(client, id)
    const settings = await loadSettings(client, locked)
    settings.characters[0].image = '/api/images/star-3'
    await saveWorld(client, locked, settings)
    return updateDraft(client, locked, locked.panels)
  })
  assert.equal(portrait.settings.artStyle, 'live')
  assert.equal(portrait.settings.library[0].artStyle, 'live')
  assert.deepEqual(portrait.settings.library[0].characters, [actor])
  const second = await createChapter({ workId: first.workId, title: '晴天', template: 'daily', story: '' })
  const other = await getSettings(second.id)
  assert.equal(other.artStyle, undefined)
  assert.equal(other.library[0].artStyle, 'live')
  assert.equal(other.library[0].characters[0].image, '/api/images/star-3')

  const reset = await saveSettings(id, {
    revision: portrait.chapter.revision,
    settings: { ...portrait.settings, artStyle: 'auto' },
  })
  assert.ok(!Object.hasOwn(reset.settings, 'artStyle'))
  assert.equal(reset.settings.style, style)
  assert.deepEqual(reset.settings.characters, portrait.settings.characters)
  assert.deepEqual(reset.chapter.panels, chapter.panels)
  assert.equal(reset.settings.library.length, 3)
  assert.equal(reset.settings.library[0].artStyle, 'live')
})
