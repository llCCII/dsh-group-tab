import assert from 'node:assert/strict'
import test from 'node:test'
import { BUST, POSE_NAMES, bustRuns, lookOf, paletteOf, poseAsset } from '../client/dumate-scene/src/people.mjs'

const whale = (modelNumber) => lookOf({ modelName: 'vendor/DeepSeek-V3', modelNumber })

test('whale has a blue-white hood, side fins, long hair and two raised tail lobes', () => {
  for (const [pose, tailY] of [['stand', 15], ['typeA', 15], ['walkA', 14], ['walkB', 16]]) {
    const { w, h, rows } = poseAsset(pose, whale(3))
    assert.deepEqual([w, h], [26, 40])
    assert.equal(rows[4].slice(9, 17), 'zzzzzzzz')
    assert.equal(rows[6][1], 'e')
    assert.equal(rows[6][22], 'c')
    assert.equal(rows[18][7], 'h')
    assert.equal(rows[18][18], 'h')
    assert.equal(rows[tailY][25], 'e')
    assert.equal(rows[tailY + 4][25], '.')
    assert.equal(rows[tailY + 8][25], 'e')
  }
})

test('whale portrait carries fins and tail, and all poses use palette colors', () => {
  const look = whale(7)
  const bust = bustRuns(look)
  const at = (x, y) => bust.find(r => r.y === y && r.x <= x && x < r.x + r.w)?.c
  assert.equal(at(0, 4), 'e')
  assert.equal(at(15, 4), 'e')
  assert.equal(at(15, 9), 'e')
  assert.equal(at(15, 11), undefined)
  assert.equal(at(15, 13), 'e')
  assert.ok(bust.every(r => r.x + r.w <= BUST && r.y < BUST))
  const pal = paletteOf(look)
  for (const runs of [bust, ...POSE_NAMES.map(pose => poseAsset(pose, look).runs)]) {
    assert.ok(runs.every(r => pal[r.c]))
  }
})

test('numbered variants retain each family mark and differ as sprites and portraits', () => {
  const families = [['deepseek-r1', 'whale', 'j'], ['doubao-1.6', 'bob', 'a'],
    ['claude-opus', 'bun', 'O'], ['gemini-3', 'perm', 'BVGQ']]
  for (const [modelName, style, colors] of families) {
    const sprites = new Set(), portraits = new Set()
    for (let modelNumber = 1; modelNumber <= 8; modelNumber++) {
      const look = lookOf({ modelName, modelNumber })
      assert.equal(look.hairStyle, style)
      const sprite = poseAsset('stand', look), bust = bustRuns(look)
      for (const color of colors) {
        assert.ok(sprite.runs.some(r => r.c === color && r.y < 10))
        assert.ok(bust.some(r => r.c === color && r.y < 10))
      }
      sprites.add(sprite.rows.join('\n'))
      portraits.add(JSON.stringify(bust))
    }
    assert.equal(sprites.size, 8)
    assert.equal(portraits.size, 8)
  }
})
