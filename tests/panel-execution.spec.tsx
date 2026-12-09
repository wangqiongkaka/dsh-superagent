// @vitest-environment jsdom
// The Execution status, a Ticket, and the Execution settings.
import { act } from 'react'
import { expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'
import { usePanel, mount, remount, all, find, tab, click, type, text, field, at } from './fixtures/panel.tsx'
import { MEMBER, server, ticketSummary, threadSummary } from './fixtures/panel-server.ts'

usePanel()
it('keeps per-Harness model, effort and fast choices through switching and reload, and clears incompatible effort', async () => {
  at({ page: 'settings', query: { group: 'execution' } })
  await mount()
  const select = (label: string, value: string) => type(field<HTMLSelectElement>(label), value)
  const check = (name: string) => click(find(name, '[role="checkbox"]'))
  await check('Codex')
  await check('DSH 原生')
  await select(zh.modelName, 'codex-deep')
  await select(zh.modelEffort, 'high')
  await select(zh.harnessFast, 'true')
  await check('Claude Code')
  expect(field<HTMLSelectElement>(zh.modelName).value).toBe('')
  await select(zh.modelName, 'claude-code-small')
  expect([...field<HTMLSelectElement>(zh.modelEffort).options].map(option => option.value)).toEqual(['', 'low'])
  await select(zh.harnessFast, 'false')
  // Both Codex and Claude Code are checked; switch model tabs without unchecking either.
  await click(find('Codex', '[role="tab"]'))
  expect(field<HTMLSelectElement>(zh.modelEffort).value).toBe('high')
  expect(field<HTMLSelectElement>(zh.harnessFast).value).toBe('true')
  await select(zh.modelName, 'codex-small')
  expect(field<HTMLSelectElement>(zh.modelEffort).value).toBe('')
  await select(zh.modelEffort, 'low')
  await click(zh.save)
  expect(server.settings.executor.harnesses).toEqual(['codex', 'claude-code'])
  expect(server.settings.executor.harnessModels).toEqual({ codex: { model: 'codex-small', thinking: 'low', fast: true },
    'claude-code': { model: 'claude-code-small', fast: false } })
  await remount()
  expect(field<HTMLSelectElement>(zh.modelName).value).toBe('codex-small')
  expect(field<HTMLSelectElement>(zh.modelEffort).value).toBe('low')
  expect(field<HTMLSelectElement>(zh.harnessFast).value).toBe('true')
})
it('supports selecting single or multiple worker Harnesses, prevents clearing the last one, and shows live load badges', async () => {
  server.harnessLoads = {
    codex: { running: 2, queued: 0, throttled: 0, waiting: 0, recent: 0, score: 6 },
    'claude-code': { running: 0, queued: 1, throttled: 0, waiting: 0, recent: 0, score: 2 },
  }
  at({ page: 'settings', query: { group: 'execution' } })
  await mount()
  const checkbox = (name: string) => all(`[role=group][aria-label="${zh.executorHarness}"] [role=checkbox]`)
    .find(item => item.textContent?.includes(name))!
  // Cannot uncheck the only remaining Harness.
  expect(checkbox('DSH 原生').getAttribute('aria-checked')).toBe('true')
  expect(checkbox('DSH 原生').getAttribute('aria-disabled')).toBe('true')
  await click(checkbox('DSH 原生'))
  expect(checkbox('DSH 原生').getAttribute('aria-checked')).toBe('true')
  // Live load badges appear only for busy Harnesses.
  expect(checkbox('Codex').textContent).toContain('忙 2')
  expect(checkbox('Claude Code').textContent).toContain('排队 1')
  // Check Codex alongside DSH -> multi-select hint appears and saves both.
  await click(checkbox('Codex'))
  expect(text()).toContain('已勾选 2 个 Harness')
  expect(text()).toContain(zh.externalHarnessHint)
  await click(zh.save)
  expect(server.settings.executor.harnesses).toEqual(['dsh', 'codex'])
  expect(server.settings.executor.harness).toBe('dsh')
  // Uncheck DSH -> single Codex selection omits `harnesses`.
  await click(checkbox('DSH 原生'))
  await click(zh.save)
  expect(server.settings.executor.harness).toBe('codex')
  expect(server.settings.executor.harnesses).toBeUndefined()
})
it('offers the Harnesses the Provider lists, and keeps a saved one it no longer offers visible', async () => {
  server.harnesses = [{ id: 'dsh', label: 'DSH 原生' }, { id: 'gemini', label: 'Gemini' }]
  server.settings.executor.harness = 'codex'
  at({ page: 'settings', query: { group: 'execution' } })
  await mount()
  const boxes = () => all(`[role=group][aria-label="${zh.executorHarness}"] [role=checkbox]`).map(item => item.textContent)
  expect(boxes()).toEqual(['DSH 原生', 'Gemini', 'codex（不可用）'])
  await click(find('Gemini', '[role="checkbox"]'))
  await click(find('codex（不可用）', '[role="checkbox"]'))
  await click(zh.save)
  expect(server.settings.executor.harness).toBe('gemini')
  expect(server.settings.executor.harnesses).toBeUndefined()
  expect(boxes()).toEqual(['DSH 原生', 'Gemini'])
})
it('shows a clear Harness catalog error without promising manual provider input when loading fails', async () => {
  const original = globalThis.fetch
  globalThis.fetch = ((url: string, init?: RequestInit) => url.includes('/harness-models/antigravity')
    ? Promise.resolve(new Response(JSON.stringify({ error: 'Provider offline' }), { status: 500, headers: { 'content-type': 'application/json' } }))
    : original(url, init)) as typeof fetch
  try {
    server.harnesses = [{ id: 'dsh', label: 'DSH' }, { id: 'codex', label: 'Codex' }, { id: 'claude-code', label: 'Claude' },
      { id: 'antigravity', label: 'Antigravity' }, { id: 'reclaude', label: 'Reclaude' }]
    at({ page: 'settings', query: { group: 'execution' } })
    await mount()
    await click(find('Antigravity', '[role="checkbox"]'))
    const alert = document.querySelector('.dt-model [role="alert"]')?.textContent ?? ''
    expect(alert).toContain('无法加载该 Harness 的模型列表')
    expect(alert).toContain('Provider offline')
    expect(alert).not.toContain('仍可填写已知的服务商和模型')
    expect(field<HTMLSelectElement>(zh.modelName).disabled).toBe(true)
  } finally { globalThis.fetch = original }
})
it('lists Tickets under Execution by who they wait on, with the Executor state and its pause as an action', async () => {
  server.tickets.open = [ticketSummary(), ticketSummary({ id: 't2', title: '执行中的工单', threads: [{ key: 'github:7',
    source: 'github', title: '#7 x', facts: { number: { value: '#7' }, autoMerge: { label: { zh: '自动合并', en: 'Auto-merge' },
      value: { zh: '已开启', en: 'on' } } } }] })]
  await mount()
  await click(zh['tab.execution'])
  expect(document.querySelector('.dt-status-title')?.textContent).toBe(zh.statusTitle)
  expect(server.requests.some(request => request.path === 'tickets?state=open&limit=20')).toBe(true)
  expect(text()).toContain(zh.executorRunning)
  expect(all('.dt-chip').map(chip => chip.textContent)).toContain('GitHub#7自动合并已开启')
  await click(zh.idleLabel)
  expect(server.requests.some(request => request.path === 'tickets?state=idle&limit=20')).toBe(true)
  expect(text()).toContain('执行器结束了当前回合')
  await click(zh['ticket.ended'])
  expect(text()).toContain('旧工单')
  expect(text()).toContain(zh['outcome.stopped'])
  expect(all('.dt-status-line .dt-lv').map(item => item.textContent)).toEqual(['执行中 2 / 3', '排队 0'])
  // The pause is its own action: an Execution settings draft started before it still saves.
  await click(find(zh['tab.settings'], '.dt-status-head button'))
  expect(tab(zh['tab.settings']).getAttribute('aria-selected')).toBe('true')
  expect(document.querySelector('.dt-settings-link[aria-current="page"]')?.textContent).toBe(zh['promptPart.runtime/work'])
  await type(field<HTMLInputElement>(zh.maxWorkers), '4')
  await click(tab(zh['tab.execution']))
  await click(zh.pauseProcessing)
  await click(zh.confirm)
  expect(server.requests.find(request => request.path === 'executor/pause')).toMatchObject({ method: 'POST', body: { paused: true } })
  expect(text()).toContain(zh.processingPaused)
  expect(find(zh.resumeProcessing).textContent).toBe(zh.resumeProcessing)
  await click(tab(zh['tab.settings']))
  await click(zh.save)
  expect(server.settings).toMatchObject({ paused: true, executor: { maxWorkers: 4 } })
})

it('stops an open Ticket from its page after confirmation', async () => {
  await mount()
  await click('修复回归')
  await click(zh.stop)
  expect(server.requests.some(request => request.path.endsWith('/stop'))).toBe(false)
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('停止“修复回归”')
  await click(zh.confirm)
  expect(server.requests.some(request => request.path === 'tickets/t1/stop' && request.method === 'POST')).toBe(true)
})

it('shows a Ticket with its stage, its Mandate details with the Trigger and Decision behind it, its Threads, and the rest behind disclosures', async () => {
  await mount()
  await click(all('.dt-open').find(button => button.textContent === '修复回归')!)
  expect(document.querySelector('.dt-page-title h2')?.textContent).toBe('修复回归')
  // Progress is in the Channels and the Session, so the page has no report section.
  expect(all('.dt-section-title').map(title => title.querySelector('.dt-section-name')?.textContent)).toEqual(['授权详情', '未送达的输入', '订阅的线程'])
  expect(document.querySelector('.dt-status-line .dt-stage')?.textContent).toBe(zh.executingLabel)
  expect(document.querySelector('.dt-status-line .dt-stage .dt-spinner')).not.toBeNull()
  // A Thread this Ticket follows reads as subscribed on its page, though no other Ticket follows it.
  expect(all('.dt-list .dt-ticket .dt-stage').map(stage => stage.textContent)).toContain(zh.threadSubscribed)
  expect(all('.dt-list .dt-ticket .dt-stage').map(stage => stage.textContent)).not.toContain(zh.threadUnsubscribed)
  expect(all('.dt-status-line .dt-lv').map(item => item.textContent)).toEqual(['授权 明确', '发起 飞书 · Alice', expect.stringMatching(/^更新 /)])
  for (const expected of ['修复登录页回归', '点名方式@ 智能体', '名单里的人明确请求，由主 Session 接单', '未送达：等待派工运行',
    'Alice：顺便改标题']) expect(text()).toContain(expected)
  expect(all('.dt-chip').map(chip => chip.textContent)).toContain('飞书团队群')
  await click(zh['term.channel'])
  expect(all('.dt-disclosure-body a').map(link => [link.textContent, link.getAttribute('href')])).toEqual([['飞书消息',
    'https://applink.feishu.cn/client/chat/open?openChatId=oc_1'], ['GitHub #42', 'https://github.com/acme/widgets/issues/42']])
  await click(zh['term.environment'])
  expect(all('.dt-disclosure-body .dt-table tr').map(row => row.textContent)).toEqual(['DSH_SUPERAGENT_DIR/w/t1',
    'DSH_SUPERAGENT_GITHUB_NUMBER—'])
  await click(document.querySelector<HTMLElement>('.dt-trigger-link')!)
  expect(tab(zh['tab.trigger']).getAttribute('aria-selected')).toBe('true')
})

it('reports a missing Ticket instead of rendering an empty page', async () => {
  at({ page: 'execution', id: 'missing' })
  await mount()
  expect(document.querySelector('.dt-hint')?.textContent).toBe(zh.ticketNotFound)
})

it('links a question to its Channel, folds consecutive automated messages among Inputs, and shows field explanations in a hover tooltip',
  async () => {
  const ci = (id: string, at: string, failed: number) => ({ id, kind: 'trigger' as const, triggerId: `c${id}`, at, delivered: true,
    trigger: { id: `c${id}`, actor: { source: 'github', id: '' }, human: false,
      preview: `CI of PR #42 at abc1234: 10 checks, ${failed} failed, 0 running.`, thread: 'github:42' } })
  const t1 = server.ticketDetails.t1!
  server.ticketDetails.t1 = { ...t1, stage: 'person', action: 'answer', attention: { id: 'q1', question: '需要确认按钮颜色' }, inputs: [ci('i3',
    '2026-09-22T00:06:00Z', 1), ci('i2', '2026-09-22T00:05:00Z', 0)] }
  await mount()
  await click(all('.dt-open').find(button => button.textContent === '修复回归')!)
  expect(all('.dt-banner a').map(link => [link.textContent, link.getAttribute('href')])).toEqual([['去飞书回答',
    'https://applink.feishu.cn/client/chat/open?openChatId=oc_1']])
  await click('已送达的输入 · 2')
  expect(all('.dt-disclosure-body .dt-row-title').map(title => title.textContent)).toEqual(['自动通知：CI of PR #42 at abc1234: 10 checks, 1 failed, 0 running.'])
  await click('同一发送者之前还有 1 条自动消息')
  expect(text()).toContain('CI of PR #42 at abc1234: 10 checks, 0 failed, 0 running.')
  await click(zh['tab.eval'])
  await click(find(zh['tab.settings'], '.dt-status-head button'))
  expect(text()).not.toContain('到期后记为未完成')
  const tip = field(zh.evalTimeout).closest('.dt-field')!.querySelector<HTMLElement>('.dt-info')!
  await act(async () => { tip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('到期后记为未完成')
  expect(tip.closest('.dt-field')!.textContent).not.toContain('到期后记为未完成')
  await act(async () => { tip.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
  expect(document.querySelector('[role="tooltip"]')).toBeNull()
})

it('offers a Ticket awaiting review its review place and Session in the page head', async () => {
  const t1 = server.ticketDetails.t1!
  server.ticketDetails.t1 = { ...t1, stage: 'person', action: 'review', threads: [threadSummary(),
    { ...threadSummary({ key: 'github:42', source: 'github', title: '#42 Fix login' }), url: 'https://github.com/acme/widgets/pull/42' }] }
  at({ page: 'execution', id: 't1' })
  await mount()
  expect(document.querySelector('.dt-status-line .dt-stage')?.textContent).toBe(zh['stage.review'])
  expect(all('.dt-page-head a').map(link => [link.textContent, link.getAttribute('href')])).toEqual([['打开 GitHub 原文',
    'https://github.com/acme/widgets/pull/42']])
})

it('keeps what a person types in the Execution settings, converting it once on save', async () => {
  await mount()
  await click(zh['tab.execution'])
  await click(find(zh['tab.settings'], '.dt-status-head button'))
  const blocked = () => field<HTMLInputElement>(zh.blockedCommands), root = () => field<HTMLInputElement>(zh.executionDirectory),
    workers = () => field<HTMLInputElement>(zh.maxWorkers)
  // A separator typed before the next command, a space inside a path and a cleared number stay as typed.
  await type(blocked(), 'gh-personal ')
  expect(blocked().value).toBe('gh-personal ')
  await type(blocked(), 'gh-personal, gh-other')
  await type(root(), '/srv/my work ')
  expect(root().value).toBe('/srv/my work ')
  await type(workers(), '')
  expect(workers().value).toBe('')
  await type(workers(), '2')
  await click(zh.save)
  expect(server.requests.find(request => request.path === 'settings/executor')?.body).toMatchObject({ value: { blockedCommands: ['gh-personal', 'gh-other'], directory: '/srv/my work ', maxWorkers: 2 } })
  expect(server.settings.executor).toMatchObject({ blockedCommands: ['gh-personal', 'gh-other'], directory: '/srv/my work', maxWorkers: 2 })
})

it('says why an Input was not delivered on its Ticket\'s page, in either language', async () => {
  const t1 = server.ticketDetails.t1!
  server.ticketDetails.t1 = { ...t1, stage: 'person', action: 'delivery', deliveryError: 'feishu: message recalled' }
  at({ page: 'execution', id: 't1' })
  await mount()
  expect(document.querySelector('.dt-status-line .dt-stage')?.textContent).toBe(zh['stage.delivery'])
  expect(document.querySelector('.dt-banner.dt-danger')?.textContent).toBe(`${zh.deliveryFailedPrefix}feishu: message recalled`)
  expect(text()).toContain(zh.inputRetryHint)
  expect(text()).not.toContain(zh.inputWaitingHint)
  expect(document.querySelector('.dt-status-line')?.textContent).toMatch(/9月\d+日/)
  await remount(en)
  expect(document.querySelector('.dt-status-line')?.textContent).toMatch(/Sep \d+/)
  expect(document.querySelector('.dt-status-line .dt-stage')?.textContent).toBe(en['stage.delivery'])
  expect(document.querySelector('.dt-banner.dt-danger')?.textContent).toBe(`${en.deliveryFailedPrefix}feishu: message recalled`)
  expect(text()).toContain(en.inputRetryHint)
})

it('tells a Ticket or Thread that does not exist from a dsh-superagent that is not answering', async () => {
  at({ page: 'execution', id: 't9' })
  await mount()
  expect(text()).toContain(zh.ticketNotFound)
  // While dsh-superagent restarts, DSH's web server answers every route with an empty 404.
  at({ page: 'execution', id: 't1' })
  server.down = true
  await remount()
  expect(text()).not.toContain(zh.ticketNotFound)
  expect(text()).toContain(zh.hostNotRunning)
  at({ page: 'trigger', id: 'feishu:oc_1:om_root' })
  await remount()
  expect(text()).not.toContain(zh.threadNotFound)
  expect(text()).toContain(zh.hostNotRunning)
})

it('gives a Ticket a bot\'s message started its basis, marks a Thread it follows for context, and an Input it handed back', async () => {
  const t1 = server.ticketDetails.t1!
  server.ticketDetails.t1 = { ...t1, mandate: { ...t1.mandate, strength: 'inferred', basis: { via: 'bot', sender: '评审机器人',
    observation: { mode: 'auto' } } },
  basis: { facts: [{ name: 'sender', value: '评审机器人' }, { name: 'bot' }, { name: 'mode', value: 'auto' }], legacy: false },
  threads: [threadSummary(), { ...threadSummary({ key: 'github:7', title: '#7 相关 Issue' }), context: true }],
  inputs: [{ id: 'i1', kind: 'trigger', triggerId: 'e2', at: '2026-09-22T00:03:00Z', delivered: true, trigger: { id: 'e2',
    actor: { source: 'feishu', id: MEMBER, name: { zh: 'Alice', en: 'Alice' } }, human: true, preview: '顺便加一个页面',
    thread: 'feishu:oc_1:om_root', handback: { reason: 'Asks for a new page', at: '2026-09-22T00:05:00Z' } } }] }
  at({ page: 'execution', id: 't1' })
  await mount()
  const facts = () => all('.dt-kv > div').map(row => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent])
  expect(facts()).toEqual(expect.arrayContaining([[zh['basis.sender'], '评审机器人'], [zh['basis.bot'], zh.yes], [zh['basis.mode'], zh['mode.auto']]]))
  expect(all('.dt-list .dt-ticket').map(row => row.querySelector('.dt-tag')?.textContent)).toEqual([undefined, zh.contextOnly])
  await click(zh.deliveredInputs.replace('{count}', '1'))
  expect(text()).toContain('已交回评估：Asks for a new page')
  await remount(en)
  expect(facts()).toEqual(expect.arrayContaining([[en['basis.bot'], en.yes]]))
  expect(all('.dt-list .dt-ticket').map(row => row.querySelector('.dt-tag')?.textContent)).toEqual([undefined, en.contextOnly])
  await click(en.deliveredInputs.replace('{count}', '1'))
  expect(text()).toContain('Handed back for an Eval: Asks for a new page')
})

it('words an ended Ticket by its outcome, on its row and its page, with a person\'s reason after it', async () => {
  const fields = { id: 't3', title: '已合并的工单', state: 'ended' as const, actions: { retry: false, stop: false },
    ended: { at: '2026-09-21T00:00:00Z', by: 'executor' as const, outcome: 'merged' as const } }
  server.tickets.ended = [ticketSummary(fields, { stage: 'ended' }), ...server.tickets.ended]
  server.ticketDetails.t3 = { ...server.ticketDetails.t1!, ...fields, stage: 'ended' }
  await mount()
  await click(zh['tab.execution'])
  await click(zh['ticket.ended'])
  expect(all('.dt-ticket-stage').map(stage => stage.textContent)).toEqual([zh['outcome.merged'], zh['outcome.stopped']])
  await click('已合并的工单')
  expect(document.querySelector('.dt-status-line .dt-stage')?.textContent).toBe(zh['outcome.merged'])
  expect(text()).toContain(zh['outcome.merged'])
  expect(text()).not.toContain('执行器结束')
  server.ticketDetails.t3 = { ...server.ticketDetails.t3, ended: { at: '2026-09-21T00:00:00Z', by: 'human', outcome: 'stopped',
    reason: '不需要了' } }
  await remount(en)
  expect(all('.dt-hint').map(hint => hint.textContent).find(line => line?.includes(en['outcome.stopped']))).toMatch(/Stopped by a person: 不需要了$/)
})

it('sends one stop for a double click on Confirm', async () => {
  at({ page: 'execution', id: 't1' })
  await mount()
  await click(zh.stop)
  const confirm = find(zh.confirm)
  await act(async () => { confirm.click(); confirm.click() })
  expect(server.requests.filter(request => request.path === 'tickets/t1/stop')).toHaveLength(1)
})

it('confirms worktree cleanup and displays its result', async () => {
  server.ticketDetails.t1 = { ...server.ticketDetails.t1!, canCleanupWorktrees: true }
  at({ page: 'execution', id: 't1' })
  await mount()
  await click(zh.cleanupWorktrees)
  expect(text()).toContain(zh.cleanupWorktreesConfirm)
  expect(server.requests.some(request => request.path === 'tickets/t1/cleanup-worktrees')).toBe(false)
  await click(zh.confirm)
  expect(server.requests.filter(request => request.path === 'tickets/t1/cleanup-worktrees')).toHaveLength(1)
  expect(text()).toContain(zh.worktreeRemoved)
})


it('shows ignored files and requires a second confirmation scoped to their repository', async () => {
  const ignored = { paths: ['lib/index.js', '.artifacts/before.png'], token: 'a'.repeat(64) }
  server.cleanupResult = [{ repository: 'example', removed: false, ignored }]
  server.ticketDetails.t1 = { ...server.ticketDetails.t1!, canCleanupWorktrees: true }
  at({ page: 'execution', id: 't1' })
  await mount()
  await click(zh.cleanupWorktrees)
  await click(zh.confirm)
  expect(text()).toContain('lib/index.js')
  expect(text()).toContain('.artifacts/before.png')
  await click(zh.cleanupIgnored)
  expect(server.requests.filter(request => request.path === 'tickets/t1/cleanup-worktrees')).toHaveLength(1)
  server.cleanupResult = [{ repository: 'example', removed: true }]
  await click(zh.confirm)
  expect(server.requests.filter(request => request.path === 'tickets/t1/cleanup-worktrees')[1]).toMatchObject({
    body: { ignored: { repository: 'example', token: ignored.token } },
  })
  expect(text()).toContain(zh.worktreeRemoved)
})


it('shows persisted cleanup after reopening the ticket and hides the cleanup button', async () => {
  server.ticketDetails.t1 = { ...server.ticketDetails.t1!, canCleanupWorktrees: false,
    worktreeCleanup: { total: 1, cleaned: [{ id: 'example', at: '2026-09-20T00:00:00Z' }] } }
  at({ page: 'execution', id: 't1' })
  await mount()
  expect(text()).toContain(zh.worktreeCleaned)
  expect([...document.querySelectorAll('button')].some(button => button.textContent === zh.cleanupWorktrees)).toBe(false)
})

it('keeps cleanup available and shows progress for partially cleaned worktrees', async () => {
  server.ticketDetails.t1 = { ...server.ticketDetails.t1!, canCleanupWorktrees: true,
    worktreeCleanup: { total: 2, cleaned: [{ id: 'example', at: '2026-09-20T00:00:00Z' }] } }
  at({ page: 'execution', id: 't1' })
  await mount()
  expect(text()).toContain('worktree 已清理 1/2')
  expect([...document.querySelectorAll('button')].some(button => button.textContent === zh.cleanupWorktrees)).toBe(true)
})

it('shows the Harness badge on Ticket rows, Ticket details, and Assignments history, and allows switching Harness on retry', async () => {
  server.harnesses = [{ id: 'dsh', label: 'DSH 原生' }, { id: 'codex', label: 'Codex' }, { id: 'claude-code', label: 'Claude Code' }]
  server.harnessLoads = { codex: { running: 2, queued: 0, throttled: 0, waiting: 0, recent: 0, score: 6 } }
  server.tickets.open = [ticketSummary({ id: 't1', harness: 'codex', actions: { retry: true, stop: true } }, { stage: 'person', action: 'failed' })]
  server.ticketDetails.t1 = {
    ...server.ticketDetails.t1!,
    harness: 'codex',
    stage: 'person',
    action: 'failed',
    actions: { retry: true, stop: true },
    sessionId: 'worker-t1--2',
    assignments: [
      { id: 'a1', state: 'ended', harness: 'dsh', ref: 'worker-t1', createdAt: '2026-09-22T00:00:00Z',
        startedAt: '2026-09-22T00:01:00Z', endedAt: '2026-09-22T00:05:00Z', endedReason: 'retried',
        report: { state: 'failed', summary: 'first failed', at: '2026-09-22T00:04:00Z' } },
      { id: 'a2', state: 'running', harness: 'codex', ref: 'worker-t1--2', createdAt: '2026-09-22T00:05:00Z',
        startedAt: '2026-09-22T00:06:00Z',
        report: { state: 'failed', summary: 'second failed', at: '2026-09-22T00:07:00Z' } },
    ],
  }
  await mount()
  await click(zh['tab.execution'])
  expect(all('.dt-harness-badge').map(badge => badge.textContent)).toEqual(['Codex'])
  await click('修复回归')
  expect(document.querySelector('.dt-status-line .dt-harness-badge')?.textContent).toBe('Codex')
  expect(all('.dt-details .dt-harness-badge').map(badge => badge.textContent)).toEqual(['Codex', 'DSH 原生'])

  // Open Retry modal: current Harness is pre-selected, live load badge appears, switching Harness shows hint and submits new Harness.
  await click(zh.retry)
  const radios = () => all('[role="dialog"] [role="radio"]')
  expect(radios().find(item => item.textContent?.includes('Codex'))?.getAttribute('aria-checked')).toBe('true')
  expect(radios().find(item => item.textContent?.includes('Codex'))?.textContent).toContain('忙 2')
  expect(radios().find(item => item.textContent?.includes('Codex'))?.textContent).toContain(zh.retryHarnessCurrent)
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain(zh.retryHarnessSwitchHint)
  await click(radios().find(item => item.textContent?.includes('Claude Code'))!)
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(zh.retryHarnessSwitchHint)
  await click(zh.confirm)
  expect(server.requests.find(request => request.path === 'tickets/t1/retry')).toMatchObject({
    method: 'POST', body: { harness: 'claude-code' },
  })
  expect(document.querySelector('.dt-status-line .dt-harness-badge')?.textContent).toBe('Claude Code')
})

it('marks an unavailable Ticket Harness disabled in the retry modal and selects an available Harness', async () => {
  server.harnesses = [{ id: 'dsh', label: 'DSH 原生' }, { id: 'claude-code', label: 'Claude Code' }]
  server.ticketDetails.t1 = {
    ...server.ticketDetails.t1!,
    harness: 'codex',
    stage: 'person',
    action: 'failed',
    actions: { retry: true, stop: true },
  }
  at({ page: 'execution', id: 't1' })
  await mount()
  await click(zh.retry)
  const radios = all('[role="dialog"] [role="radio"]')
  const unavailable = radios.find(item => item.textContent?.includes('Codex（不可用）')) as HTMLButtonElement | undefined
  expect(unavailable?.disabled).toBe(true)
  expect(radios.find(item => item.textContent?.includes('DSH 原生'))?.getAttribute('aria-checked')).toBe('true')
  await click(zh.confirm)
  expect(server.requests.find(request => request.path === 'tickets/t1/retry')).toMatchObject({
    method: 'POST', body: { harness: 'dsh' },
  })
})
