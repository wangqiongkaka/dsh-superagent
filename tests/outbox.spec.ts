/** Outbox delivery when processing is paused or a Source kind registers late. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboundMessage } from '../src/core/index.ts'
import { CliError, Commands } from '../src/infra/commands.ts'
import type { SourceKind } from '../src/sources/kind.ts'
import { backfillChat } from '../src/sources/feishu-loops.ts'
import { feishuKind } from '../src/sources/feishu.ts'
import { CHAT, MEMBER, feishu, startRuntime, type Host } from './fixtures/host.ts'

let h: Host
beforeEach(async () => { h = await startRuntime() })
afterEach(async () => { await h.stop() })
async function at(ms: number) {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms })
  try { await h.runtime.pump(); await h.runtime.sendReplies() } finally { vi.useRealTimers() }
}

it('holds every message while processing is paused, and sends it once processing resumes', async () => {
  const lark = vi.mocked(Commands.prototype.lark)
  await h.runtime.settings.pause(true, 'panel')
  lark.mockClear()
  h.runtime.outbox.send({ id: 'held', channel: feishu('1', 'x').channel!, text: '已合并。', kind: 'notice' })
  await h.runtime.sendReplies()
  expect([h.runtime.outbox.status('held'), lark.mock.calls.length]).toEqual(['pending', 0])
  await h.runtime.settings.pause(false, 'panel')
  await h.runtime.pump(); await h.runtime.sendReplies()
  expect(h.runtime.outbox.status('held')).toBe('sent')
  expect(JSON.stringify(lark.mock.calls)).toContain('已合并。')
})

it('maps a quoted Feishu acknowledgement back to its request and stops exactly that ticket', async () => {
  const lark = vi.mocked(Commands.prototype.lark)
  const ordinary = lark.getMockImplementation()!
  lark.mockImplementation(async (args, cwd) => {
    if (args[1] === '+messages-reply' && args.includes('om_1')) return { message_id: 'om_ack' }
    if (args.includes('/open-apis/im/v1/messages')) return { items: [{
      message_id: 'om_3', chat_id: CHAT, root_id: 'om_1', parent_id: 'om_ack', create_time: String(Date.parse('2026-09-09T00:00:03Z')),
      sender: { id: MEMBER, sender_type: 'user' }, body: { content: '{"text":"取消"}' },
    }] }
    return ordinary(args, cwd)
  })
  const { ticket } = await h.acceptedTicket(feishu('1', '修复回归'))
  const other = await h.acceptedTicket(feishu('2', '另一个请求'))
  const source = h.runtime.context(feishuKind)
  await backfillChat(source, CHAT, false, '2026-09-09T00:00:00Z', '2026-09-09T00:00:05Z', new AbortController().signal)
  await h.runtime.idle()
  expect(h.runtime.store.tickets.get(ticket.id)?.ended?.outcome).toBe('stopped')
  expect(h.runtime.store.tickets.get(other.ticket.id)?.ended).toBeUndefined()
  expect(h.runtime.store.tickets.list()).toHaveLength(2)
  expect(lark.mock.calls.map(([args]) => args).find(args => args[1] === '+messages-reply' && args.includes('om_3')))
    .toEqual(expect.arrayContaining([expect.stringContaining('已执行的动作不会撤销')]))
})

it('rejects an old routing card after a Feishu correction and dispatches only the current batch', async () => {
  const lark = vi.mocked(Commands.prototype.lark)
  const ordinary = lark.getMockImplementation()!
  lark.mockImplementation(async (args, cwd) => {
    if (args.includes('/open-apis/im/v1/messages')) return { items: [{
      message_id: 'om_3', chat_id: CHAT, root_id: 'om_1', parent_id: 'om_1', create_time: String(Date.parse('2026-09-09T00:00:03Z')),
      sender: { id: MEMBER, sender_type: 'user' }, body: { content: '{"text":"更正：只改列表"}' },
    }] }
    return ordinary(args, cwd)
  })
  const early = feishu('1', '旧需求')
  const peer = feishu('2', '同批其他消息', { root_id: 'om_1' })
  h.runtime.engine.receive(early); h.runtime.engine.receive(peer)
  await h.runtime.idle()
  // Pump directly since the test queued both Triggers in one batch before requesting a pass.
  await h.runtime.pump(); await h.runtime.idle()
  const old = h.relays(h.runtime.masterId).find(item => item.kind === 'candidate')!
  await backfillChat(h.runtime.context(feishuKind), CHAT, false, '2026-09-09T00:00:00Z', '2026-09-09T00:00:05Z', new AbortController().signal)
  await h.runtime.idle()
  const latest = h.relays(h.runtime.masterId).filter(item => item.kind === 'candidate').at(-1)!
  const request = { kind: 'accept', title: '改列表', worktree_name: 'fix-list', acknowledgement: '收到，改列表。' }
  expect(latest).toMatchObject({ text: '只改列表', strength: 'explicit' })
  expect(latest.eval_id).not.toBe(old.eval_id)
  await expect(h.route({ ...request, trigger_id: peer.id, eval_id: old.eval_id })).rejects.toThrow(/Eval/)
  expect(h.runtime.store.tickets.list()).toHaveLength(0)
  await h.route({ ...request, trigger_id: latest.trigger_id, eval_id: latest.eval_id })
  await h.runtime.idle()
  const [ticket] = h.runtime.store.tickets.list()
  expect(ticket?.origin.triggerIds).toEqual([peer.id, latest.trigger_id])
})

it('keeps a message for a Source that is not installed waiting, and sends it once the Source\'s kind registers', async () => {
  const sent: OutboundMessage[] = []
  const probe: SourceKind<Record<string, never>> = { kind: 'probe', title: { zh: '探针', en: 'Probe' }, description: { zh: '', en: '' }, health: [],
    schema: z.object({}).strict(), fields: [],
    channel: { send: async (_host, message) => { sent.push(message); return 'sent' }, link: () => ({ url: '', label: { zh: '探针', en: 'Probe' } }) } }
  h.runtime.outbox.send({ id: 'waiting', channel: { source: 'probe', thread: 'probe:1', address: {} }, text: 'Done', kind: 'reply' })
  await h.runtime.sendReplies()
  expect([h.runtime.outbox.status('waiting'), h.runtime.health.reply?.state]).toEqual(['pending', 'ready'])
  h.runtime.sources.register(probe)
  // A message whose Source was not installed is tried again after 5 seconds.
  await at(5000)
  expect([h.runtime.outbox.status('waiting'), sent.map(message => message.id)]).toEqual(['sent', ['waiting']])
})

it('settles a failed reply and clears its alert when plain fallback succeeds, without sending it again', async () => {
  const lark = vi.mocked(Commands.prototype.lark)
  lark.mockRejectedValue(new CliError('internal error', 2200))
  h.runtime.outbox.send({ id: 'thread-failed', channel: feishu('1', 'x').channel!, text: '已完成。', kind: 'reply' })
  await h.runtime.sendReplies(); await at(5000); await at(15_000)
  expect(h.runtime.outbox.status('thread-failed')).toBe('pending')
  expect(h.runtime.health.reply?.state).toBe('error')
  lark.mockClear()
  lark.mockImplementation(async args => {
    if (args.includes('--reply-in-thread')) throw new CliError('internal error', 2200)
    return {}
  })
  await at(35_000)
  expect(h.runtime.outbox.status('thread-failed')).toBe('sent')
  expect(h.runtime.store.read.failingReplies()).toEqual([])
  expect(h.runtime.health.reply).toMatchObject({ state: 'ready', detail: 'Nothing waiting' })
  expect(lark).toHaveBeenCalledTimes(2)
  await at(300_000)
  expect(lark).toHaveBeenCalledTimes(2)
})
