import { afterEach, expect, it, vi } from 'vitest'
import { feishu, startRuntime, type Host } from './fixtures/host.ts'
import type { WorkerMcpServer } from '../src/app/external-tools.ts'
import { deferred, waitUntil } from './fixtures/async.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { workerGitConfig } from '../src/infra/environment.ts'

let h: Host | undefined
afterEach(async () => { await h?.stop(); h = undefined })

it.each(['codex', 'claude-code'] as const)('passes the %s selection to managed workers and validates settings before saving', async harness => {
  h = await startRuntime()
  const bridge = { managedSessionOptionsVersion: 1, models: vi.fn(), validateManagedSessionSelection: vi.fn(async () => {}),
    manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  const settings = h.runtime.store.settings()
  const selection = { model: 'deep', thinking: 'high', fast: false }
  await h.runtime.settings.save('executor', { ...settings.executor, harness, harnessModels: { [harness]: selection } },
    h.runtime.store.blockRevision('executor'), 'panel')
  expect(bridge.validateManagedSessionSelection).toHaveBeenCalledWith(h.runtime.masterId, harness, selection)
  const { sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  expect(bridge.manageSession).toHaveBeenCalledWith(sessionId, expect.objectContaining({ harness, selection }))
  const saved = h.runtime.store.settings().executor
  bridge.validateManagedSessionSelection.mockRejectedValueOnce(new Error('模型不支持此推理强度'))
  await expect(h.runtime.settings.save('executor', { ...saved, harnessModels: { [harness]: { model: 'small', thinking: 'high' } } },
    h.runtime.store.blockRevision('executor'), 'panel')).rejects.toThrow('模型不支持此推理强度')
  expect(h.runtime.store.settings().executor).toEqual(saved)
})

it('runs workers on any Harness the Provider offers, and refuses to switch to one it does not', async () => {
  h = await startRuntime()
  expect(await h.runtime.sessions.harnesses()).toEqual([{ id: 'dsh', label: 'DSH' }])
  const offered = [{ id: 'dsh', label: 'DSH 原生' }, { id: 'gemini', label: 'Gemini' }]
  const bridge = { managedHarnesses: vi.fn(async () => offered), manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  expect(await h.runtime.sessions.harnesses()).toEqual(offered)
  const settings = h.runtime.store.settings()
  await expect(h.runtime.settings.save('executor', { ...settings.executor, harness: 'codex' }, h.runtime.store.blockRevision('executor'), 'panel'))
    .rejects.toThrow('codex')
  await h.runtime.settings.save('executor', { ...settings.executor, harness: 'gemini' }, h.runtime.store.blockRevision('executor'), 'panel')
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  expect(ticket.execution?.harness).toBe('gemini')
  expect(bridge.manageSession).toHaveBeenCalledWith(sessionId, expect.objectContaining({ harness: 'gemini' }))
  // A Harness kept from before still saves with other fields after the Provider stops offering it.
  bridge.managedHarnesses.mockResolvedValue([{ id: 'dsh', label: 'DSH 原生' }])
  const saved = h.runtime.store.settings().executor
  await h.runtime.settings.save('executor', { ...saved, maxWorkers: 2 }, h.runtime.store.blockRevision('executor'), 'panel')
  expect(h.runtime.store.settings().executor).toMatchObject({ harness: 'gemini', maxWorkers: 2 })
})

it('rejects explicit choices with an old Provider instead of silently ignoring them', async () => {
  h = await startRuntime()
  const bridge = { manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  const executor = { ...h.runtime.store.settings().executor, harness: 'codex' as const, harnessModels: { codex: { fast: true } } }
  await expect(h.runtime.settings.save('executor', executor, h.runtime.store.blockRevision('executor'), 'panel')).rejects.toThrow('升级')
  h.runtime.store.saveSettings({ ...h.runtime.store.settings(), executor })
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  expect(h.runtime.store.tickets.get(ticket.id)?.assignments.at(-1)?.report).toMatchObject({ state: 'failed', summary: expect.stringContaining('升级') })
  expect(bridge.manageSession).not.toHaveBeenCalledWith(sessionId, expect.anything())
})

it.each(['codex', 'claude-code'] as const)('links only secondary worktrees for %s and persists the successful setup', async harness => {
  h = await startRuntime()
  const bridge = { manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}), linkProjects: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, executor: { ...settings.executor, harness } })
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  const primary = ticket.execution!.repositories![0]!
  h.runtime.store.tickets.save({ ...ticket, execution: { ...ticket.execution!, primaryRepository: primary.id,
    repositories: [{ ...primary, worktree: { base: '/projects/frontend', directory: ticket.execution!.directory } },
      { ...primary, id: 'backend', worktree: { base: '/projects/backend', directory: '/projects/backend-worktrees/task' } }] } })
  await h.runtime.sessions.ensure(sessionId, ticket.execution!.directory, ticket.title, 'worker')
  expect(bridge.linkProjects).toHaveBeenCalledExactlyOnceWith({ sessionId, workspaceIds: [], paths: ['/projects/backend-worktrees/task'] })
  expect(h.runtime.store.tickets.get(ticket.id)!.execution!.projectsLinked).toBe(true)
  await h.runtime.sessions.ensure(sessionId, ticket.execution!.directory, ticket.title, 'worker')
  expect(bridge.linkProjects).toHaveBeenCalledTimes(1)
})

it('does not mark linking complete when the provider fails, allowing an explicit retry', async () => {
  h = await startRuntime()
  const bridge = { manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}), linkProjects: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, executor: { ...settings.executor, harness: 'codex' } })
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  const primary = ticket.execution!.repositories![0]!
  h.runtime.store.tickets.save({ ...ticket, execution: { ...ticket.execution!, primaryRepository: primary.id,
    repositories: [primary, { ...primary, id: 'backend', worktree: { base: '/projects/backend', directory: '/projects/backend-worktrees/task' } }] } })
  bridge.linkProjects.mockRejectedValueOnce(new Error('busy'))
  await expect(h.runtime.sessions.ensure(sessionId, ticket.execution!.directory, ticket.title, 'worker')).rejects.toThrow('busy')
  expect(h.runtime.store.tickets.get(ticket.id)!.execution!.projectsLinked).toBeUndefined()
  await h.runtime.sessions.ensure(sessionId, ticket.execution!.directory, ticket.title, 'worker')
  expect(h.runtime.store.tickets.get(ticket.id)!.execution!.projectsLinked).toBe(true)
})

it.each(['codex', 'claude-code'] as const)('runs new %s tickets with scoped tools, keeps the main Session native and preserves the ticket Harness', async harness => {
  h = await startRuntime()
  type Managed = { owner: string; harness: string; context?: () => Promise<{ instructions: string; environment: Record<string, string | undefined>; mcpServers: WorkerMcpServer[] }> }
  const managed = new Map<string, Managed>()
  const bridge = { manageSession: vi.fn(async (id: string, options: Managed) => { managed.set(id, options) }),
    releaseManagedSession: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  await waitUntil(() => managed.get(h!.runtime.masterId)?.harness === 'dsh')
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, executor: { ...settings.executor, harness } })
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  expect(managed.get(h.runtime.masterId)?.harness).toBe('dsh')
  expect(managed.get(sessionId)?.harness).toBe(harness)
  expect(ticket.execution?.harness).toBe(harness)
  const context = await managed.get(sessionId)!.context!()
  expect(context.instructions).toContain('dsh-superagent prompt revision')
  expect(context.instructions).toContain('orchestrator_report')
  expect(context.instructions).toContain('dsh-superagent-feishu')
  const cli = h.runtime.deployment.feishu!.cli
  expect(context.environment.DSH_SUPERAGENT_FEISHU_CLI).toBe(cli)
  expect(context.environment.GIT_CONFIG_GLOBAL).toBe(workerGitConfig(h.runtime.deployment.stateDir))
  expect(context.instructions).toContain(`DSH_SUPERAGENT_FEISHU_CLI = ${JSON.stringify(cli)}`)
  expect(context.instructions).toContain('"$DSH_SUPERAGENT_FEISHU_CLI"')
  const current = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...current, executor: { ...current.executor, harness: 'dsh' } })
  await h.runtime.sessions.ensure(sessionId, ticket.execution!.directory, ticket.title, 'worker')
  expect(managed.get(sessionId)?.harness).toBe(harness)
  const server = context.mcpServers[0]!
  const listed = await fetch(server.url, { method: 'POST', headers: { authorization: server.headers[0]!.value },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  const names: string[] = (await listed.json()).result.tools.map((tool: { name: string }) => tool.name)
  expect(names).toContain('orchestrator_report')
  expect(names.some(name => name.startsWith('orchestrator_memory_'))).toBe(false)
  const call = (args: unknown) => fetch(server.url, { method: 'POST', headers: { authorization: server.headers[0]!.value },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'orchestrator_report', arguments: args } }) })
  const response = await call({ state: 'blocked', summary: '等待确认', human_action: '按钮应该使用哪种颜色？' })
  expect((await response.json()).result.isError).toBeUndefined()
  expect(h.runtime.store.tickets.get(ticket.id)?.attention?.question).toBe('按钮应该使用哪种颜色？')
  h.runtime.engine.stopTicket(ticket.id)
  await h.runtime.idle()
  expect((await call({ state: 'ready', summary: '完成' })).status).toBe(403)
  expect(bridge.releaseManagedSession).toHaveBeenCalledWith(sessionId, 'dsh-superagent')
})

it('fails an external ticket without the provider instead of silently running the native worker', async () => {
  h = await startRuntime()
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, executor: { ...settings.executor, harness: 'codex' } })
  const { ticket } = await h.acceptedTicket(feishu('1', '修复回归'))
  expect(h.runtime.store.tickets.get(ticket.id)?.assignments.at(-1)?.report).toMatchObject({ state: 'failed',
    summary: expect.stringContaining('dsh-harness-provider') })
})

it('returns the final MCP report before closing the worker process', async () => {
  h = await startRuntime()
  let context!: () => Promise<{ mcpServers: WorkerMcpServer[] }>
  const release = vi.fn(async () => {})
  h.ctx.reflect.provide('harness' as never, { manageSession: async (_id: string, options: { harness: string; context?: typeof context }) => {
    if (options.context) context = options.context
  }, releaseManagedSession: release })
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, executor: { ...settings.executor, harness: 'codex' } })
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  const idle = deferred()
  vi.spyOn(h.ctx.agents.get(SessionId(sessionId))!, 'whenIdle').mockImplementation(() => idle.promise)
  const server = (await context()).mcpServers[0]!
  try {
    const response = await fetch(server.url, { method: 'POST', headers: { authorization: server.headers[0]!.value },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'orchestrator_report', arguments: { state: 'ready', summary: '修复完成', public_reply: '修复完成' } } }) })
    expect((await response.json()).result.isError).toBeUndefined()
    expect(h.runtime.store.tickets.get(ticket.id)?.ended?.outcome).toBe('completed')
    expect(release).not.toHaveBeenCalled()
    idle.resolve()
    await waitUntil(() => release.mock.calls.length === 1)
  } finally { idle.resolve() }
})

it('allows only the panel to change the worker Harness', async () => {
  h = await startRuntime()
  const settings = h.runtime.store.settings()
  await expect(h.runtime.settings.save('executor', { ...settings.executor, harness: 'codex' }, h.runtime.store.blockRevision('executor'), 'tool'))
    .rejects.toThrow()
  expect(h.runtime.store.settings().executor.harness).toBe('dsh')
})

it('rejects ended worker turns before a late provider while leaving live turns alone', async () => {
  h = await startRuntime()
  const provider = vi.fn(async () => ({ kind: 'enter' as const, messages: [] }))
  h.ctx.on('agent/pre-step', provider, { prepend: true })
  const bridge = { manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  await waitUntil(() => bridge.manageSession.mock.calls.length > 0)
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  const agent = h.ctx.agents.get(SessionId(sessionId))!
  const turn = () => Promise.resolve().then(() => h!.ctx.waterfall('agent/pre-step', {
    agent, messages: [], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' },
  }, async () => ({ kind: 'enter', messages: [] })))
  await turn()
  expect(provider).toHaveBeenCalledTimes(1)
  h.runtime.engine.stopTicket(ticket.id)
  await h.runtime.idle()
  provider.mockRejectedValue(new Error('工单管理接口尚未恢复'))
  await expect(turn()).rejects.toThrow('该工单已结束，原会话仅供查看')
  expect(provider).toHaveBeenCalledTimes(1)
})

it('reads external Harness models via dispatchModels when offered and falls back to models on older Providers', async () => {
  h = await startRuntime()
  const catalog = { models: [{ id: 'neon', label: 'Neon', thinkingOptionIds: ['high'] }], defaultModel: { id: 'neon', label: 'Neon' },
    thinkingOptions: [{ id: 'high', label: 'High' }], defaultThinkingOptionId: 'high', configOptions: [], error: null }
  const dispatchModels = vi.fn(async () => catalog)
  const models = vi.fn(async () => { throw new Error('strict sessionId only') })
  h.ctx.reflect.provide('harness' as never, { managedSessionOptionsVersion: 1, dispatchModels, models,
    validateManagedSessionSelection: vi.fn(async () => {}), manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) })
  expect(await h.runtime.sessions.models('antigravity')).toEqual(catalog)
  expect(dispatchModels).toHaveBeenCalledExactlyOnceWith({ harness: 'antigravity' })
  expect(models).not.toHaveBeenCalled()
  await h.stop()
  h = await startRuntime()
  const legacyModels = vi.fn(async () => catalog)
  h.ctx.reflect.provide('harness' as never, { managedSessionOptionsVersion: 1, models: legacyModels,
    validateManagedSessionSelection: vi.fn(async () => {}), manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) })
  expect(await h.runtime.sessions.models('codex')).toEqual(catalog)
  expect(legacyModels).toHaveBeenCalledExactlyOnceWith({ sessionId: h.runtime.masterId, harness: 'codex' })
})

it('lets a worker finish its own post-report step after ending a ticket, while still blocking new turns, steers, and stopped tickets', async () => {
  h = await startRuntime()
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '排查原因'))
  const agent = h.ctx.agents.get(SessionId(sessionId))!
  const step = (stepNum: number, messages: unknown[] = []) => Promise.resolve().then(() => h!.ctx.waterfall('agent/pre-step', {
    agent, messages: messages as never, turn: 1, step: stepNum, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' },
  }, async () => ({ kind: 'enter', messages: [] })))
  h.runtime.engine.report(ticket.id, { state: 'ready', summary: '排查完成', publicReply: '排查完成' })
  expect(h.runtime.store.tickets.get(ticket.id)?.ended).toMatchObject({ by: 'executor', outcome: 'completed' })
  // Post-report continuation step in the same turn finishes cleanly without a spurious turn error.
  await expect(step(2)).resolves.toEqual({ kind: 'enter', messages: [] })
  // Any new turn or incoming message in the ended session is still rejected.
  await expect(step(1)).rejects.toThrow('该工单已结束，原会话仅供查看')
  await expect(step(2, [{ id: 'm1' }])).rejects.toThrow('该工单已结束，原会话仅供查看')
  // A human-stopped ticket still blocks even a continuation step.
  const second = await h.acceptedTicket(feishu('2', '停止任务'))
  const secondAgent = h.ctx.agents.get(SessionId(second.sessionId))!
  h.runtime.engine.stopTicket(second.ticket.id)
  await expect(Promise.resolve().then(() => h!.ctx.waterfall('agent/pre-step', {
    agent: secondAgent, messages: [], turn: 1, step: 2, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' },
  }, async () => ({ kind: 'enter', messages: [] })))).rejects.toThrow('该工单已结束，原会话仅供查看')
})

it('saves multiple Harnesses, enforces panel-only changes, and dispatches new tickets by live busyness', async () => {
  h = await startRuntime()
  const offered = [{ id: 'dsh', label: 'DSH 原生' }, { id: 'codex', label: 'Codex' }, { id: 'claude-code', label: 'Claude Code' }]
  const bridge = {
    managedSessionOptionsVersion: 1,
    managedHarnesses: vi.fn(async () => offered),
    dispatchModels: vi.fn(),
    validateManagedSessionSelection: vi.fn(async () => {}),
    manageSession: vi.fn(async () => {}),
    releaseManagedSession: vi.fn(async () => {}),
  }
  h.ctx.reflect.provide('harness' as never, bridge)
  const settings = h.runtime.store.settings()
  // Non-panel callers cannot change `harnesses`.
  await expect(h.runtime.settings.save('executor', { ...settings.executor, harness: 'codex', harnesses: ['codex', 'claude-code'] },
    h.runtime.store.blockRevision('executor'), 'tool')).rejects.toThrow()
  // Rejects an unavailable Harness added to the multi-select list.
  await expect(h.runtime.settings.save('executor', { ...settings.executor, harness: 'codex', harnesses: ['codex', 'gemini'] },
    h.runtime.store.blockRevision('executor'), 'panel')).rejects.toThrow('gemini')
  // Panel can save multiple Harnesses and validates each external selection.
  await h.runtime.settings.save('executor', {
    ...settings.executor,
    harness: 'codex',
    harnesses: ['codex', 'claude-code'],
    harnessModels: { codex: { model: 'codex-a' }, 'claude-code': { model: 'claude-b' } },
  }, h.runtime.store.blockRevision('executor'), 'panel')
  expect(bridge.validateManagedSessionSelection).toHaveBeenCalledWith(h.runtime.masterId, 'codex', { model: 'codex-a' })
  expect(bridge.validateManagedSessionSelection).toHaveBeenCalledWith(h.runtime.masterId, 'claude-code', { model: 'claude-b' })
  expect(h.runtime.store.settings().executor.harnesses).toEqual(['codex', 'claude-code'])

  // First ticket with random = 0 picks codex (weight 1 vs 1).
  const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
  try {
    const first = await h.acceptedTicket(feishu('1', '任务一'))
    expect(first.ticket.execution?.harness).toBe('codex')
    // Make codex busy (open running ticket already recorded), so codex weight drops while claude-code stays idle.
    // With codex waiting/running (score > 0) and claude-code idle (score = 0), random = 0.45 picks claude-code.
    randomSpy.mockReturnValue(0.45)
    const second = await h.acceptedTicket(feishu('2', '任务二'))
    expect(second.ticket.execution?.harness).toBe('claude-code')
    // Single-entry `harnesses` normalizes back to single `harness` without `harnesses`.
    const current = h.runtime.store.settings().executor
    await h.runtime.settings.save('executor', { ...current, harness: 'claude-code', harnesses: ['claude-code'] },
      h.runtime.store.blockRevision('executor'), 'panel')
    expect(h.runtime.store.settings().executor.harness).toBe('claude-code')
    expect(h.runtime.store.settings().executor.harnesses).toBeUndefined()
  } finally {
    randomSpy.mockRestore()
  }
})

it('switches Harness on retry in a fresh Session on the same workspace, preserves Assignment history, and locks the old Session', async () => {
  h = await startRuntime()
  const offered = [{ id: 'dsh', label: 'DSH 原生' }, { id: 'codex', label: 'Codex' }, { id: 'claude-code', label: 'Claude Code' }]
  const bridge = {
    managedSessionOptionsVersion: 1,
    managedHarnesses: vi.fn(async () => offered),
    dispatchModels: vi.fn(),
    validateManagedSessionSelection: vi.fn(async () => {}),
    manageSession: vi.fn(async () => {}),
    releaseManagedSession: vi.fn(async () => {}),
    linkProjects: vi.fn(async () => {}),
  }
  h.ctx.reflect.provide('harness' as never, bridge)
  const settings = h.runtime.store.settings()
  await h.runtime.settings.save('executor', {
    ...settings.executor,
    harness: 'codex',
    harnessModels: { codex: { model: 'codex-a' }, 'claude-code': { model: 'claude-b' } },
  }, h.runtime.store.blockRevision('executor'), 'panel')
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '修复回归'))
  expect(ticket.execution?.harness).toBe('codex')
  // Mark projectsLinked on the first session to verify switching Harness clears it for the new Session.
  h.runtime.store.tickets.save({ ...ticket, execution: { ...ticket.execution!, projectsLinked: true } })
  h.runtime.engine.report(ticket.id, { state: 'failed', summary: 'Error: stream destroyed' })

  // Switch from codex to claude-code on retry.
  h.runtime.engine.retryTicket(ticket.id, 'claude-code')
  await h.runtime.idle()
  const switched = h.runtime.store.tickets.get(ticket.id)!
  const secondSession = `worker-${ticket.id}--2`
  expect(switched.execution?.harness).toBe('claude-code')
  expect(switched.execution?.sessionId).toBe(secondSession)
  expect(switched.execution?.projectsLinked).toBeUndefined()
  expect(switched.assignments.map(item => ({ harness: item.harness, sessionId: item.sessionId, state: item.state }))).toEqual([
    { harness: 'codex', sessionId: undefined, state: 'ended' },
    { harness: 'claude-code', sessionId: secondSession, state: 'running' },
  ])
  expect(bridge.releaseManagedSession).toHaveBeenCalledWith(sessionId, 'dsh-superagent')
  expect(bridge.manageSession).toHaveBeenCalledWith(secondSession, expect.objectContaining({
    harness: 'claude-code', selection: { model: 'claude-b' },
  }))
  // Re-linking secondary worktrees works on the rotated Session once primaryRepository is configured.
  const primary = switched.execution!.repositories![0]!
  h.runtime.store.tickets.save({ ...switched, execution: { ...switched.execution!, primaryRepository: primary.id,
    repositories: [{ ...primary, worktree: { base: '/projects/frontend', directory: switched.execution!.directory } },
      { ...primary, id: 'backend', worktree: { base: '/projects/backend', directory: '/projects/backend-worktrees/task' } }] } })
  await h.runtime.sessions.ensure(secondSession, switched.execution!.directory, switched.title, 'worker')
  expect(bridge.linkProjects).toHaveBeenCalledWith({ sessionId: secondSession, workspaceIds: [], paths: ['/projects/backend-worktrees/task'] })
  expect(h.runtime.store.tickets.get(ticket.id)!.execution!.projectsLinked).toBe(true)
  // Restore original repositories before the next launch so prepareDirectory uses the real workspace.
  h.runtime.store.tickets.save({ ...h.runtime.store.tickets.get(ticket.id)!, execution: switched.execution })
  // The fresh Session receives the complete ticket brief + retry note.
  expect(h.relays(secondSession).at(-1)).toMatchObject({
    ticket_id: ticket.id, title: ticket.title, note: expect.stringContaining('A person retried this ticket'),
  })
  // The superseded old Session refuses new turns while the new Session stays runnable.
  const oldAgent = h.ctx.agents.get(SessionId(sessionId))!
  const newAgent = h.ctx.agents.get(SessionId(secondSession))!
  const preStep = (agent: typeof oldAgent) => Promise.resolve().then(() => h!.ctx.waterfall('agent/pre-step', {
    agent, messages: [], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' },
  }, async () => ({ kind: 'enter', messages: [] })))
  await expect(preStep(oldAgent)).rejects.toThrow('该工单已切换到新的执行会话，原会话仅供查看')
  await expect(preStep(newAgent)).resolves.toEqual({ kind: 'enter', messages: [] })

  // Switching from claude-code to native dsh allocates a third Session and clears execution.harness.
  h.runtime.engine.report(ticket.id, { state: 'failed', summary: 'Error: claude unavailable' })
  h.runtime.engine.retryTicket(ticket.id, 'dsh')
  await h.runtime.idle()
  const onDsh = h.runtime.store.tickets.get(ticket.id)!
  const thirdSession = `worker-${ticket.id}--3`
  expect(onDsh.execution?.harness).toBeUndefined()
  expect(onDsh.execution?.sessionId).toBe(thirdSession)
  expect(bridge.manageSession).toHaveBeenCalledWith(thirdSession, { owner: 'dsh-superagent', harness: 'dsh' })
})

it('clears unconsumed dsh-superagent inbox messages when a worker ends its own ticket, while keeping user-typed messages', async () => {
  h = await startRuntime()
  const bridge = { manageSession: vi.fn(async () => {}), releaseManagedSession: vi.fn(async () => {}) }
  h.ctx.reflect.provide('harness' as never, bridge)
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, executor: { ...settings.executor, harness: 'codex' } })
  const { ticket, sessionId } = await h.acceptedTicket(feishu('1', '排查原因'))
  const agent = h.ctx.agents.get(SessionId(sessionId))!
  // Simulate an external Harness running its turn while orchestrator steer messages sit unconsumed in agent.inbox.
  await h.runtime.sessions.prompt(sessionId, 'stale-steer', 'follow-up payload', 'steer')
  const userMessage = { id: 'user-msg-1', role: 'user', content: [{ type: 'text', text: '人工输入' }], source: { kind: 'user', rpcId: 'r1' } } as never
  agent.followup(userMessage)
  expect(agent.inbox.nextStep.some(item => item.source.kind === 'dsh-superagent')).toBe(true)

  h.runtime.engine.report(ticket.id, { state: 'ready', summary: '排查完成', publicReply: '排查完成' })

  // Unconsumed dsh-superagent relays are removed so DSH does not start a spurious post-end error turn.
  expect([...agent.inbox.nextStep, ...agent.inbox.nextTurn].filter(item => item.source.kind === 'dsh-superagent')).toEqual([])
  // A person's own typed message stays in the inbox so the guard can inform them directly.
  expect(agent.inbox.nextTurn.map(item => item.id)).toContain('user-msg-1')
})
