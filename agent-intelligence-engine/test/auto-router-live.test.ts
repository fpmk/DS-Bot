// Live verification of the auto router against the production agent loop driver: the
// claim operation is the real one, so this proves a selection made while input is claimed
// is recorded before the loop prepares the step that uses it.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { AgentIntelligence, SILENT_LOGGER, resolveConfig } from '../lib/core/index.js'
import { installAutoRouter } from '../lib/dsh/auto-router.js'

function harnessRoot(): string | undefined {
  const here = resolve(import.meta.dirname, '..')
  const repo = resolve(here, '..')
  const candidates = [
    process.env.DSH_HARNESS,
    join(repo, 'ds-bot', 'dev', 'harness'),
    join(repo, 'deepseek-harness'),
    join(dirname(repo), 'deepseek-harness'),
  ].filter((entry): entry is string => entry !== undefined && entry !== '')
  return candidates.find(candidate => existsSync(join(candidate, 'node_modules', '@deepseek-ai', 'dsh-agent-loop-testkit', 'lib', 'index.js')))
}

const root = harnessRoot()

test('a claim-time selection is recorded before the loop prepares the step', { skip: root === undefined ? 'no DSH harness installation found' : false }, async () => {
  const load = (name: string) => import(pathToFileURL(join(root as string, 'node_modules', '@deepseek-ai', name, 'lib', 'index.js')).href)
  const { Context } = await load('cordis')
  const { SessionId } = await load('dsh-session')
  const { createUserMessage } = await load('dsh-llm')
  const { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } = await load('dsh-agent-loop-testkit')

  const ctx = new Context()
  let disposeRouter: (() => void) | undefined
  try {
    await mountAgentLoopTestDependencies(ctx)
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(SessionId('aie-live'), { provider: 'base-co', model: 'base-1' })
    assert.equal(agent.model.current()?.provider, 'base-co')

    const engine = new AgentIntelligence({
      config: resolveConfig({ mode: 'assisted', models: { fast: 'fast-co/fast-1', reasoning: 'reason-co/reason-1' } }),
    })
    disposeRouter = installAutoRouter({ ctx, engine, logger: SILENT_LOGGER })

    agent.inbox.append('next-turn', createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }))
    harness.claim(agent, 'next-turn', 1)

    const current = agent.model.current()
    assert.equal(current?.provider, 'fast-co', 'the claim-time route replaced the initial model')
    assert.equal(current?.model, 'fast-1')
    assert.equal(engine.summary().metrics.decisions, 1)
  } finally {
    disposeRouter?.()
    const fiber = (ctx as { fiber?: { dispose?: () => Promise<unknown> } }).fiber
    await fiber?.dispose?.()
  }
})
