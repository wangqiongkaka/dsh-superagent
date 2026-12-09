/** Per-Harness busyness scoring and load-aware weighted random dispatch for new tickets. */
import { liveTicket, ticketStage, type Ticket } from '../core/index.ts'

/** Real-time load snapshot of one worker Harness used for dispatch weighting and panel display. */
export interface HarnessLoad {
  /** Open tickets currently holding a worker slot or launching on this Harness. */
  running: number
  /** Open tickets queued for launch or waiting on a transient-failure backoff retry on this Harness. */
  queued: number
  /** Open tickets currently waiting on a model-budget retry (rate limit / quota pressure) on this Harness. */
  throttled: number
  /** Other open tickets on this Harness (idle or waiting on a person) that may wake at any time. */
  waiting: number
  /** Ended tickets dispatched to this Harness within the recent activity window. */
  recent: number
  /** Weighted busyness score computed from the counts above; higher means busier. */
  score: number
}

/** Ended tickets created within this window still contribute a light recent-activity signal. */
export const RECENT_WINDOW_MS = 15 * 60_000

/** Weights turning per-Harness live signals into one comparable busyness score. */
export const BUSYNESS_WEIGHTS = {
  running: 3,
  queued: 2,
  throttled: 3,
  waiting: 0.5,
  recent: 0.5,
} as const

/** Live runtime probes supplied by the executor to classify each open ticket. */
export interface HarnessLoadProbes {
  running(ticket: Ticket): boolean
  resuming(ticket: Ticket): boolean
  throttled(ticket: Ticket): boolean
}

const emptyLoad = (): HarnessLoad => ({ running: 0, queued: 0, throttled: 0, waiting: 0, recent: 0, score: 0 })

const isQueued = (ticket: Ticket): boolean => {
  const stage = ticketStage(ticket)
  return stage.stage === 'working' && stage.action === 'queued'
}

/** Compute the weighted busyness score from one Harness's raw signal counts. */
export function harnessBusynessScore(load: Omit<HarnessLoad, 'score'>): number {
  return load.running * BUSYNESS_WEIGHTS.running
    + load.queued * BUSYNESS_WEIGHTS.queued
    + load.throttled * BUSYNESS_WEIGHTS.throttled
    + load.waiting * BUSYNESS_WEIGHTS.waiting
    + load.recent * BUSYNESS_WEIGHTS.recent
}

/**
 * Aggregate real-time busyness per Harness from all tickets and live executor probes.
 * Every id in `candidates` is guaranteed an entry (zeroed when idle).
 */
export function computeHarnessLoads(tickets: readonly Ticket[], probes: HarnessLoadProbes,
  candidates: readonly string[] = [], nowMs = Date.now()): Record<string, HarnessLoad> {
  const loads: Record<string, HarnessLoad> = {}
  const ensure = (id: string) => loads[id] ??= emptyLoad()
  for (const id of candidates) ensure(id)
  const cutoff = nowMs - RECENT_WINDOW_MS
  for (const ticket of tickets) {
    const id = ticket.execution?.harness ?? 'dsh'
    if (!liveTicket(ticket)) {
      const created = Date.parse(ticket.createdAt)
      if (Number.isFinite(created) && created >= cutoff) ensure(id).recent += 1
      continue
    }
    const entry = ensure(id)
    if (probes.throttled(ticket)) entry.throttled += 1
    if (probes.running(ticket)) entry.running += 1
    else if (isQueued(ticket) || probes.resuming(ticket)) entry.queued += 1
    else entry.waiting += 1
  }
  for (const entry of Object.values(loads)) entry.score = harnessBusynessScore(entry)
  return loads
}

/**
 * Pick one Harness from `configured` for a new ticket using inverse-busyness weighted random sampling (`1 / (1 + score)`).
 * When `available` is known and overlaps `configured`, unavailable Harnesses are skipped so a removed Harness does not fail new work;
 * when only one candidate remains, it is returned directly without randomness.
 */
export function pickHarnessByLoad(configured: readonly string[], loads: Readonly<Record<string, HarnessLoad>>,
  available?: ReadonlySet<string>, random: () => number = Math.random): string {
  if (configured.length <= 1) return configured[0] ?? 'dsh'
  const active = available ? configured.filter(id => available.has(id)) : []
  const pool = active.length ? active : configured
  if (pool.length === 1) return pool[0]!
  const weights = pool.map(id => 1 / (1 + Math.max(0, loads[id]?.score ?? 0)))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let cursor = Math.min(Math.max(random(), 0), 1 - Number.EPSILON) * total
  for (let index = 0; index < pool.length; index++) {
    cursor -= weights[index]!
    if (cursor < 0) return pool[index]!
  }
  return pool.at(-1)!
}
