import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeScreenshot, extractJson, parseVisionResponse, visualDiff } from '../lib/vision/index.js'
import type { RgbaImage } from '../lib/vision/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function image(width: number, height: number, fill = 0): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4).fill(fill)
  for (let offset = 3; offset < data.length; offset += 4) data[offset] = 255
  return { width, height, data }
}

function paint(target: RgbaImage, box: { x: number; y: number; width: number; height: number }, value: number): void {
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const offset = (y * target.width + x) * 4
      target.data[offset] = value
      target.data[offset + 3] = 255
    }
  }
}

test('model answers are read from plain, fenced or prose-wrapped JSON', () => {
  assert.deepEqual(extractJson('{"targets":[]}'), { targets: [] })
  assert.deepEqual(extractJson('```json\n{"targets":[]}\n```'), { targets: [] })
  assert.deepEqual(extractJson('Here it is: {"targets":[]} done'), { targets: [] })
  assert.equal(extractJson('no json here'), undefined)
})

test('targets are validated, clamped, filtered and sorted', () => {
  const answer = JSON.stringify({
    targets: [
      { target: 'Low', location: { x: 10, y: 10 }, confidence: 0.1 },
      { target: 'Connect Wallet', elementType: 'button', location: { x: 9999, y: -20 }, confidence: 0.96, interaction: 'click', expectedResult: 'modal opens', bbox: { x: 900, y: -20, width: 120, height: 40 } },
      { target: 'Search', elementType: 'input', location: { x: 200, y: 100 }, confidence: 0.7, interaction: 'nonsense', alternatives: [{ target: 'Search field', confidence: 0.6, location: { x: 210, y: 110 } }] },
    ],
  })
  const parsed = parseVisionResponse(answer, viewport, 0.4)
  assert.equal(parsed.error, undefined)
  assert.deepEqual(parsed.targets.map(target => target.target), ['Connect Wallet', 'Search'])
  assert.deepEqual(parsed.targets[0]?.location, { x: 1279, y: 0 })
  assert.equal(parsed.targets[1]?.interaction, 'click')
  assert.equal(parsed.targets[1]?.alternatives[0]?.target, 'Search field')
})

test('an unusable answer reports why instead of inventing targets', () => {
  assert.match(parseVisionResponse('nothing', viewport).error ?? '', /no target list/)
  assert.match(parseVisionResponse('{"targets":[{"target":"x","location":{"x":1,"y":1},"confidence":0.1}]}', viewport).error ?? '', /confidence/)
})

test('analyzeScreenshot asks one model call and returns validated data', async () => {
  const prompts: string[] = []
  const result = await analyzeScreenshot({
    request: { image: 'base64', viewport, target: 'Connect Wallet' },
    complete: async ({ prompt }) => {
      prompts.push(prompt)
      return { model: 'vision-co/flash', text: '```json\n{"targets":[{"target":"Connect Wallet","location":{"x":820,"y":420},"confidence":0.96,"interaction":"click"}]}\n```' }
    },
  })
  assert.equal(result.targets[0]?.target, 'Connect Wallet')
  assert.equal(result.model, 'vision-co/flash')
  assert.match(prompts[0] ?? '', /1280x900/)
  assert.match(prompts[0] ?? '', /Connect Wallet/)
})

test('a failing vision call degrades to an error result', async () => {
  const result = await analyzeScreenshot({
    request: { image: 'x', viewport },
    complete: async () => { throw new Error('vision route unavailable') },
  })
  assert.deepEqual(result.targets, [])
  assert.match(result.error ?? '', /unavailable/)
})

test('identical images are unchanged', () => {
  const before = image(64, 32)
  const after = image(64, 32)
  assert.deepEqual(visualDiff(before, after), { changed: false, ratio: 0, regions: [] })
})

test('a changed rectangle is reported as one region', () => {
  const before = image(64, 32)
  const after = image(64, 32)
  paint(after, { x: 8, y: 8, width: 10, height: 10 }, 255)
  const result = visualDiff(before, after)
  assert.equal(result.changed, true)
  assert.equal(result.regions.length, 1)
  const region = result.regions[0]!
  assert.ok(region.x <= 8 && region.y <= 8 && region.x + region.width >= 18 && region.y + region.height >= 18)
})

test('tolerance suppresses sub-threshold noise', () => {
  const before = image(64, 32)
  const after = image(64, 32)
  paint(after, { x: 0, y: 0, width: 4, height: 4 }, 5)
  assert.equal(visualDiff(before, after, { tolerance: 10 }).changed, false)
  assert.equal(visualDiff(before, after).changed, true)
})

test('ignore boxes exclude expected regions', () => {
  const before = image(64, 32)
  const after = image(64, 32)
  const box = { x: 30, y: 10, width: 4, height: 4 }
  paint(after, box, 255)
  assert.equal(visualDiff(before, after, { ignore: [box] }).changed, false)
  assert.equal(visualDiff(before, after).changed, true)
})

test('different image sizes count as a full change', () => {
  const result = visualDiff(image(10, 10), image(20, 10))
  assert.equal(result.changed, true)
  assert.deepEqual(result.regions[0], { x: 0, y: 0, width: 20, height: 10 })
})
