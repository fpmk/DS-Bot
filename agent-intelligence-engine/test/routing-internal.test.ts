import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentIntelligence, INTERNAL_ROUTE_CLASS } from '../lib/core/service.js'
import { TEST_PLAN_ROUTE_CLASS, planTest } from '../lib/testing/index.js'
import { VISION_ROUTE_CLASS, analyzeScreenshot } from '../lib/vision/index.js'

const MODELS = [
  { provider: 'fast-co', id: 'fast-1', inputModalities: ['text'] },
  { provider: 'cheap-co', id: 'cheap-1', inputModalities: ['text'] },
  { provider: 'reason-co', id: 'reason-1', inputModalities: ['text'], reasoningEfforts: ['low', 'high'] },
  { provider: 'eye-co', id: 'eye-1', inputModalities: ['text', 'image'] },
]

function fakeLlm() {
  return {
    listProviders: () => [{ id: 'fast-co', name: 'Fast Co' }, { id: 'cheap-co', name: 'Cheap Co' }, { id: 'reason-co', name: 'Reason Co' }, { id: 'eye-co', name: 'Eye Co' }],
    listModels: (provider: string) => MODELS.filter(model => model.provider === provider),
  }
}

function engineWithRoutes() {
  return new AgentIntelligence({
    config: {
      mode: 'assisted',
      models: {
        fast: 'fast-co/fast-1',
        economy: 'cheap-co/cheap-1',
        reasoning: 'reason-co/reason-1',
        decision: 'reason-co/reason-1',
        vision: 'eye-co/eye-1',
      },
    },
    llm: fakeLlm(),
  })
}

test('the internal mapping is explicit: fast for plugin calls, economy only for cheap retries', () => {
  assert.deepEqual(INTERNAL_ROUTE_CLASS, {
    'ui-test-plan': 'fast',
    'vision-locate': 'fast',
    'vision-analyze': 'fast',
    'vision-recheck': 'economy',
    'execution-step': 'fast',
    'cheap-retry': 'economy',
  })
  assert.equal(TEST_PLAN_ROUTE_CLASS, 'fast')
  assert.deepEqual(VISION_ROUTE_CLASS, { locate: 'fast', analyze: 'fast', recheck: 'economy' })
})

test('an internal call routes on its own class, not on what the turn is doing', () => {
  const engine = engineWithRoutes()
  const plan = engine.routeInternal('ui-test-plan', { text: 'debug the flaky checkout flow' })
  assert.equal(plan.routeClass, 'fast')
  assert.equal(plan.route?.provider, 'fast-co')
  assert.match(plan.reason, /internal ui-test-plan → fast/)

  const recheck = engine.routeInternal('vision-recheck', { text: 'confirm the button is still there' })
  assert.equal(recheck.routeClass, 'economy')
  assert.equal(recheck.route?.provider, 'cheap-co')
  // A vision need moves the model to one that accepts images, but the call is still a
  // cheap re-check: the class is what the accounting and the escalation use.
  const visual = engine.routeInternal('vision-recheck', { text: 'confirm the button is still there', vision: true })
  assert.equal(visual.routeClass, 'economy')
  assert.equal(visual.route?.provider, 'eye-co')

  // A turn-level class is not internal: it keeps whatever the policy picks.
  const turn = engine.route({ text: 'debug the flaky checkout flow', routeClass: 'reasoning' })
  assert.equal(turn.routeClass, 'reasoning')
  assert.equal(turn.route?.provider, 'reason-co')
})

test('execution steps run on fast and a failed step retries on economy', async () => {
  const engine = engineWithRoutes()
  const calls: string[] = []
  let failures = 0
  engine.useHost({
    complete: async ({ route }) => {
      calls.push(`${route.provider}/${route.model}`)
      // The planning call is the only strong call; the internal step fails once so the
      // retry has to leave it for the cheap-route class.
      if (calls.length === 2 && failures === 0) {
        failures += 1
        throw new Error('model said no')
      }
      return { text: '{"operations":[]}' }
    },
  })
  const report = await engine.execute({ objective: 'rename the file', taskId: 'routing-exec' })
  assert.equal(calls[0], 'reason-co/reason-1', 'planning keeps the decision route')
  assert.equal(calls[1], 'fast-co/fast-1', 'the execution step is an internal call on fast')
  assert.equal(calls[2], 'cheap-co/cheap-1', 'the retry is the cheap class')
  // The engine counts successful calls only; the planning call happens before it runs.
  assert.equal(report.llmCalls, 1, 'the failed attempt is not counted as a call')
  assert.equal(report.steps[0]?.attempts, 2, 'the step records the retry')
})

test('UI-test planning asks for the fast class', async () => {
  const seen: Array<string | undefined> = []
  const planned = await planTest({
    objective: 'submit the form',
    baseUrl: 'https://example.test/form',
    complete: async request => {
      seen.push(request.routeClass)
      return { text: '{"steps":[{"action":"goto","url":"https://example.test/form","description":"open"}]}' }
    },
  })
  assert.equal(planned.usedModel, true)
  assert.deepEqual(seen, ['fast'])
})

test('vision calls carry fast, and a re-check carries economy', async () => {
  const viewport = { width: 100, height: 100, dpr: 1, scrollX: 0, scrollY: 0 }
  const classes: Array<string | undefined> = []
  const answer = { text: '{"targets":[{"target":"Go","location":{"x":1,"y":1},"confidence":0.9}]}' }
  await analyzeScreenshot({
    request: { image: 'base64', viewport, target: 'Go' },
    complete: async request => { classes.push(request.routeClass); return answer },
  })
  await analyzeScreenshot({
    request: { image: 'base64', viewport, target: 'Go' },
    purpose: 'recheck',
    complete: async request => { classes.push(request.routeClass); return answer },
  })
  assert.deepEqual(classes, ['fast', 'economy'])
})
