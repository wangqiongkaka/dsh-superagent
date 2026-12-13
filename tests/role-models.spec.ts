import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AgentModel, modelSelectionProjectionDefinition as fold, type Agent, type AgentOptions, type ModelSelection } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { applyRoleModel, initializeRoleModel } from '../src/app/role-models.ts'
const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())); vi.restoreAllMocks() })
/** A Session log with DSH 0.3's real AgentModel and selection projection over it. */
function fixture() {
  const ctx = new Context(); contexts.push(ctx)
  const resolve = vi.fn(async (value: ModelSelection) => value)
  const flush = vi.fn(async () => {})
  const globalDefault = vi.fn()
  ctx.reflect.provide('llm', { resolveCallConfig: resolve })
  ctx.reflect.provide('sessionPersistence', { flush })
  ctx.reflect.provide('sessionController', { selectModel: globalDefault })
  const events: { type: string; data: unknown }[] = []
  const session = {
    append: (type: string, data: unknown) => { events.push({ type, data }) },
    snapshotEvents: () => events,
    requestHeader: () => events.findLast(event => event.type === 'request/header')?.data as never,
  } as unknown as Session
  const readState = () => events.reduce((state, event) => fold.apply(state, event as never), fold.init(undefined as never, 0 as never))
  const model = new AgentModel(readState, session, { provider: 'host', model: 'default' } as AgentOptions)
  const agent = { ctx, session, model } as unknown as Agent
  const record = (config: ModelSelection) => { session.append('request/header', { header: { config }, reason: 'initial' }) }
  return { ctx, agent, resolve, flush, globalDefault, record, selections: () => events.filter(event => event.type === 'model/selection') }
}
it('seeds a new Session with the role model as its next step selection, without saving the host default', async () => {
  const { ctx, agent, flush, globalDefault } = fixture()
  await initializeRoleModel(ctx, agent, { provider: 'worker-provider', model: 'worker-model' })
  expect(agent.model.current()).toEqual({ provider: 'worker-provider', model: 'worker-model' })
  expect(flush).toHaveBeenCalledOnce()
  expect(globalDefault).not.toHaveBeenCalled()
})
it.each(['header', 'selection'])('preserves a resumed Session with existing %s', async kind => {
  const { ctx, agent, resolve, record } = fixture()
  const existing = { provider: 'existing', model: 'keep' }
  if (kind === 'header') record(existing)
  else agent.session.append('model/selection', existing)
  await initializeRoleModel(ctx, agent, { provider: 'worker', model: 'new' })
  expect(resolve).not.toHaveBeenCalled()
  expect(agent.model.current()).toEqual(existing)
})
it('inherits the host when unset and fails unavailable routes before recording a selection', async () => {
  const { ctx, agent, resolve, selections } = fixture()
  await initializeRoleModel(ctx, agent, null)
  expect(agent.model.current()).toEqual({ provider: 'host', model: 'default' })
  resolve.mockRejectedValueOnce(new Error('unknown provider'))
  await expect(initializeRoleModel(ctx, agent, { provider: 'unknown', model: 'x' })).rejects.toThrow('unknown provider')
  expect(selections()).toEqual([])
})
it('switches an existing Session for its next step and yields to a later manual switch', async () => {
  const { ctx, agent, flush, globalDefault, record } = fixture()
  record({ provider: 'deepseek', model: 'flash' })
  const saved = { provider: 'openai', model: 'gpt-6.1-sol', reasoningEffort: 'high' }
  expect(await applyRoleModel(ctx, agent, saved)).toBe(true)
  expect(agent.model.current()).toEqual(saved)
  expect(flush).toHaveBeenCalledOnce()
  expect(globalDefault).not.toHaveBeenCalled()
  // The request that used it retires the pending choice; the Session keeps the saved model.
  record(saved as ModelSelection)
  expect(agent.model.current()).toEqual(saved)
  // A manual switch in the chat selector is the latest selection and wins.
  const manual = { provider: 'anthropic', model: 'claude' }
  agent.model.select(manual)
  expect(agent.model.current()).toEqual(manual)
})
it('switches back to the current DSH default when cleared to null, and no-ops when unavailable', async () => {
  const { ctx, agent, record, selections } = fixture()
  record({ provider: 'deepseek', model: 'flash' })
  expect(await applyRoleModel(ctx, agent, null)).toBe(false)
  expect(selections()).toEqual([])
  ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'openai', model: 'gpt-6.1-sol', reasoningEffort: ReasoningEffortId('high') }) })
  expect(await applyRoleModel(ctx, agent, null)).toBe(true)
  expect(agent.model.current()).toEqual({ provider: 'openai', model: 'gpt-6.1-sol', reasoningEffort: 'high' })
})
