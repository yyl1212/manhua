import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createWork } from '../lib/comics'
import { pool } from '../lib/db'
import { migrate } from '../lib/ai/db'
import {
  archiveBibleAsset,
  listBible,
  resolveBibleSnapshot,
  saveBibleAsset,
} from '../lib/ai/bible'
import { AiFailure } from '../lib/ai/types'

test(
  '作品级设定集支持角色多服装、场景与道具参考图，且快照独立于后续修改',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const schema = 'bible_' + randomUUID().replaceAll('-', '')
    url.searchParams.set('options', '-c search_path=' + schema)
    process.env.DATABASE_URL = url.toString()
    const db = pool()
    await db.query('CREATE SCHEMA ' + schema)
    t.after(async () => {
      await db.query('DROP SCHEMA ' + schema + ' CASCADE')
      await db.end()
    })
    await migrate()

    const ch = await createWork({
      title: '长篇连载测试',
      mode: 'serial',
      template: 'daily',
      topics: [],
      story: '第一话开篇。',
    })
    const other = await createWork({
      title: '另一部作品',
      mode: 'single',
      template: 'free',
      topics: [],
      story: '独立故事。',
    })

    // 创建主角、两套服装、带参考图的场景与道具
    const actor = await saveBibleAsset(ch.workId, {
      kind: 'character',
      name: '小岚',
      description: '黑色齐肩短发，圆框眼镜',
      image: '/api/images/star-1',
    })
    const outfitDaily = await saveBibleAsset(ch.workId, {
      kind: 'outfit',
      parentId: actor.id,
      name: '日常黄衫',
      description: '明黄色卫衣配深蓝长裤',
      image: '/api/images/star-2',
    })
    const outfitWinter = await saveBibleAsset(ch.workId, {
      kind: 'outfit',
      parentId: actor.id,
      name: '冬装大衣',
      description: '墨绿色呢子大衣与红色围巾',
    })
    const scene = await saveBibleAsset(ch.workId, {
      kind: 'scene',
      name: '和室矮桌',
      description: '午后暖光，榻榻米与木矮桌',
      image: '/api/images/star-3',
    })
    const prop = await saveBibleAsset(ch.workId, {
      kind: 'prop',
      name: '白瓷茶杯',
      description: '圆腹无柄白瓷杯，共两只',
      image: '/api/images/star-4',
    })

    // 边界校验：服装必须绑定同作品角色；角色/场景/道具不允许 parentId；外部链接拒绝
    await assert.rejects(
      saveBibleAsset(ch.workId, { kind: 'outfit', name: '无归属服装' }),
      AiFailure,
    )
    await assert.rejects(
      saveBibleAsset(other.workId, { kind: 'outfit', parentId: actor.id, name: '跨作品服装' }),
      AiFailure,
    )
    await assert.rejects(
      saveBibleAsset(ch.workId, { kind: 'outfit', parentId: scene.id, name: '绑到场景' }),
      AiFailure,
    )
    await assert.rejects(
      saveBibleAsset(ch.workId, { kind: 'scene', parentId: actor.id, name: '场景误绑' }),
      AiFailure,
    )
    await assert.rejects(
      saveBibleAsset(ch.workId, {
        kind: 'prop',
        name: '外链道具',
        image: 'https://example.com/cup.png',
      }),
      AiFailure,
    )

    // 查询完整树结构
    const bible = await listBible(ch.workId)
    assert.equal(bible.characters.length, 1)
    assert.equal(bible.characters[0].outfits.length, 2)
    assert.equal(bible.scenes[0].image, '/api/images/star-3')
    assert.equal(bible.props[0].image, '/api/images/star-4')

    // 解析单话快照：选用冬装大衣（无独立图时自动回退主角基础定稿）与日常黄衫（覆盖定稿图）
    const snapDaily = await resolveBibleSnapshot(ch.workId, {
      characters: [{ id: actor.id, outfitId: outfitDaily.id }],
      sceneIds: [scene.id],
      propIds: [prop.id],
    })
    assert.equal(snapDaily.characters[0].image, '/api/images/star-2')
    assert.match(snapDaily.characters[0].description, /日常黄衫/)
    assert.equal(snapDaily.scenes[0].image, null)
    assert.match(snapDaily.propNotes, /白瓷茶杯/)

    const snapWinter = await resolveBibleSnapshot(ch.workId, {
      characters: [{ id: actor.id, outfitId: outfitWinter.id }],
    })
    assert.equal(snapWinter.characters[0].image, '/api/images/star-1')
    assert.match(snapWinter.characters[0].description, /冬装大衣/)

    // 归档主角会级联软归档其子服装，但已导出的 snapDaily 对象不受影响
    const afterArchive = await archiveBibleAsset(ch.workId, actor.id)
    assert.equal(afterArchive.characters.length, 0)
    assert.equal(afterArchive.scenes.length, 1)
    assert.equal(afterArchive.props.length, 1)
    assert.equal(snapDaily.characters[0].name, '小岚')

    // 已归档角色不可再被新话选用
    await assert.rejects(
      resolveBibleSnapshot(ch.workId, { characters: [{ id: actor.id }] }),
      AiFailure,
    )
  },
)
