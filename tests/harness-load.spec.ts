import { describe, expect, it } from 'vitest'
import type { Ticket } from '../src/core/index.ts'
import { BUSYNESS_WEIGHTS, RECENT_WINDOW_MS, computeHarnessLoads, harnessBusynessScore, pickHarnessByLoad } from '../src/executor/harness-load.ts'

function fakeTicket(id: string, options: {
  harness?: string
  state?: 'pending' | 'running' | 'ended'
  ended?: boolean
  createdAt?: string
} = {}): Ticket {
  const createdAt = options.createdAt ?? '2026-12-09T09:00:00.000Z'
  const state = options.state ?? (options.ended ? 'ended' : 'running')
  return {
    id,
    title: `Ticket ${id}`,
    decisionId: `d-${id}`,
    mandate: { strength: 'explicit', policyVersion: 'v1', basis: { via: 'addressed', addressed: 'mention' }, actor: { source: 'feishu', id: 'u1' }, scope: 's' },
    channels: [],
    assignments: [{ id: `a-${id}`, state, createdAt, ...(state === 'running' ? { startedAt: createdAt } : {}) }],
    inputs: [],
    undelivered: [],
    createdAt,
    updatedAt: createdAt,
    origin: { triggerId: `tr-${id}`, triggerIds: [`tr-${id}`] },
    execution: { name: `work-${id}`, directory: `/tmp/${id}`, assignment: '', ...(options.harness && options.harness !== 'dsh' ? { harness: options.harness } : {}) },
    ...(options.ended ? { ended: { at: createdAt, by: 'executor', outcome: 'completed' } } : {}),
  }
}

describe('computeHarnessLoads', () => {
  const now = Date.parse('2026-12-09T09:10:00.000Z')

  it('scores running, queued, resuming, throttled, waiting and recent ended tickets per Harness', () => {
    const runningSet = new Set(['t-run'])
    const resumingSet = new Set(['t-resume'])
    const throttledSet = new Set(['t-run', 't-throttled'])
    const tickets = [
      fakeTicket('t-run', { harness: 'codex', state: 'running' }),
      fakeTicket('t-queue', { harness: 'codex', state: 'pending' }),
      fakeTicket('t-resume', { harness: 'claude-code', state: 'running' }),
      fakeTicket('t-throttled', { harness: 'claude-code', state: 'running' }),
      fakeTicket('t-recent', { harness: 'antigravity', ended: true, createdAt: new Date(now - 5 * 60_000).toISOString() }),
      fakeTicket('t-old', { harness: 'antigravity', ended: true, createdAt: new Date(now - RECENT_WINDOW_MS - 60_000).toISOString() }),
      fakeTicket('t-dsh-wait', { state: 'running' }),
    ]
    const loads = computeHarnessLoads(tickets, {
      running: ticket => runningSet.has(ticket.id),
      resuming: ticket => resumingSet.has(ticket.id),
      throttled: ticket => throttledSet.has(ticket.id),
    }, ['dsh', 'codex', 'claude-code', 'antigravity', 'pi'], now)

    expect(loads.codex).toEqual({
      running: 1, queued: 1, throttled: 1, waiting: 0, recent: 0,
      score: BUSYNESS_WEIGHTS.running + BUSYNESS_WEIGHTS.queued + BUSYNESS_WEIGHTS.throttled,
    })
    expect(loads['claude-code']).toEqual({
      running: 0, queued: 1, throttled: 1, waiting: 1, recent: 0,
      score: BUSYNESS_WEIGHTS.queued + BUSYNESS_WEIGHTS.throttled + BUSYNESS_WEIGHTS.waiting,
    })
    expect(loads.antigravity).toEqual({
      running: 0, queued: 0, throttled: 0, waiting: 0, recent: 1,
      score: BUSYNESS_WEIGHTS.recent,
    })
    expect(loads.dsh).toEqual({
      running: 0, queued: 0, throttled: 0, waiting: 1, recent: 0,
      score: BUSYNESS_WEIGHTS.waiting,
    })
    expect(loads.pi).toEqual({ running: 0, queued: 0, throttled: 0, waiting: 0, recent: 0, score: 0 })
  })
})

describe('pickHarnessByLoad', () => {
  const scoreOnly = (score: number) => ({ running: 0, queued: 0, throttled: 0, waiting: 0, recent: 0, score })

  it('returns the sole configured Harness without consulting randomness', () => {
    let called = false
    expect(pickHarnessByLoad(['codex'], {}, undefined, () => { called = true; return 0.5 })).toBe('codex')
    expect(called).toBe(false)
  })

  it('samples uniformly when all candidates are equally idle, and favors less busy Harnesses by inverse busyness', () => {
    const idleLoads = { codex: scoreOnly(0), 'claude-code': scoreOnly(0) }
    expect(pickHarnessByLoad(['codex', 'claude-code'], idleLoads, undefined, () => 0.49)).toBe('codex')
    expect(pickHarnessByLoad(['codex', 'claude-code'], idleLoads, undefined, () => 0.51)).toBe('claude-code')

    // codex has score 3 -> weight 1/4 = 0.25; claude-code has score 0 -> weight 1.0 (total 1.25; boundary 0.2).
    const skewed = { codex: scoreOnly(harnessBusynessScore({ running: 1, queued: 0, throttled: 0, waiting: 0, recent: 0 })), 'claude-code': scoreOnly(0) }
    expect(pickHarnessByLoad(['codex', 'claude-code'], skewed, undefined, () => 0.19)).toBe('codex')
    expect(pickHarnessByLoad(['codex', 'claude-code'], skewed, undefined, () => 0.21)).toBe('claude-code')
    expect(pickHarnessByLoad(['codex', 'claude-code'], skewed, undefined, () => 1)).toBe('claude-code')
  })

  it('skips unavailable Harnesses when available ones exist, and falls back to configured Harnesses if none are available', () => {
    const loads = { codex: scoreOnly(6), 'claude-code': scoreOnly(0), gemini: scoreOnly(0) }
    const available = new Set(['codex', 'claude-code'])
    expect(pickHarnessByLoad(['codex', 'claude-code', 'gemini'], loads, available, () => 0.99)).toBe('claude-code')
    expect(pickHarnessByLoad(['codex', 'gemini'], loads, new Set(['codex']), () => 0.99)).toBe('codex')
    // When nothing in `configured` is available, never silently switch to an unselected Harness.
    expect(pickHarnessByLoad(['gemini', 'pi'], {}, new Set(['dsh']), () => 0.1)).toBe('gemini')
  })
})
