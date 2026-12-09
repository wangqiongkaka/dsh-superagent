/** Context-aware shared UI widgets: page/section headers, timestamps, Markdown rendering, Harness badges, and confirmation actions. */
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import type { HarnessOption } from '../app/harness.ts'
import type { HarnessLoad } from '../executor/harness-load.ts'
import type { SetupProblem } from '../setup.ts'
import { Button, Icon, InfoTip, Modal, StateDot, type DotState, type IconName } from './controls.tsx'
import { inlines, linkify, markdownBlocks, type Inline } from './markdown.ts'
import { useAction, usePanel, usePanelData } from './provider.tsx'
import { settingsRoute, type SettingsGroup } from './route.ts'
import { errorText, fullTime, readableMarkers, setupText, when, type T } from './text.ts'

const external = { target: '_blank', rel: 'noopener noreferrer' } as const

export function When({ at }: { at: string | undefined }) {
  const { t } = usePanel()
  return <time dateTime={at} title={fullTime(at, t('lang'))}>{when(at, t('lang'))}</time>
}
export function SetupMessage({ problem, lead }: { problem: Pick<SetupProblem, 'code' | 'values'>; lead?: boolean }) {
  const { t } = usePanel()
  const text = setupText(t, problem)
  return <>
    {lead ? t('setupProblem', { detail: text }) : text}
    {problem.values.output && <span className="dt-detail dt-mono dt-clamp">{problem.values.output}</span>}
  </>
}
export function Section({ title, count, children, action, hint, badge, icon }: {
  title: string; count?: number | string; children: ReactNode; action?: ReactNode; hint?: string; badge?: ReactNode; icon?: IconName
}) {
  return <section className="dt-section">
    <h2 className="dt-section-title">
      {icon && <span className="dt-section-icon"><Icon name={icon} size={14} /></span>}<span className="dt-section-name">{title}</span>
      {count !== undefined && <span className="dt-count">{count}</span>}{hint && <InfoTip text={hint} />}{badge}
      {action && <span style={{ marginLeft: 'auto' }}>{action}</span>}
    </h2>
    {children}
  </section>
}
export function Hint({ children }: { children: ReactNode }) { return <p className="dt-hint">{children}</p> }
export function LabelValue({ label, value }: { label: string; value: ReactNode }) {
  return <span className="dt-lv"><span className="dt-lv-label">{label}</span> <span className="dt-lv-value">{value}</span></span>
}
export function KeyValues({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="dt-kv">{rows.map(([key, value], index) => <div key={index}
    style={{ display: 'contents' }}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
}

function Inlines({ parts }: { parts: Inline[] }) {
  return <>{parts.map((part, index) => part.kind === 'bold' ? <strong key={index}>{part.text}</strong>
    : part.kind === 'code' ? <code key={index} className="dt-code">{part.text}</code>
    : part.kind === 'link' ? <a key={index} className="dt-inline-link" href={part.url} title={part.url} {...external}>{part.text}</a>
    : <Fragment key={index}>{part.text}</Fragment>)}</>
}
/** Renders a safe Markdown subset (headings, lists, paragraphs, bold, inline code, links) without interpreting raw HTML. */
export function MarkdownLite({ text }: { text: string }) {
  const { t } = usePanel()
  return <div className="dt-md">{markdownBlocks(readableMarkers(t, text)).map((block, index) => {
    if (block.kind !== 'list') return <p key={index} className={block.kind === 'heading' ? 'dt-md-heading' : undefined}><Inlines
      parts={inlines(block.text)} /></p>
    const items = block.items.map((item, at) => <li key={at}><Inlines parts={inlines(item)} /></li>)
    return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>
  })}</div>
}
function MoreToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = usePanel()
  return <button type="button" className="dt-textlink dt-more" aria-expanded={open} onClick={onToggle}>{open ? t('collapse')
    : t('expand')}</button>
}
export function ClampText({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 480 || text.split('\n').length > 8
  return <>
    <div className={long && !open ? 'dt-event-text dt-clamp-8' : 'dt-event-text'}><Inlines parts={linkify(text)} /></div>
    {long && <MoreToggle open={open} onToggle={() => setOpen(!open)} />}
  </>
}

const KNOWN_HARNESS_LABELS: Readonly<Record<string, string>> = {
  dsh: 'DSH',
  codex: 'Codex',
  'claude-code': 'Claude Code',
  antigravity: 'Antigravity',
  reclaude: 'Reclaude',
}
/** Resolves a Harness ID to the Provider's display label, falling back to a readable name for known IDs. */
export function harnessLabel(id: string | undefined, options?: readonly HarnessOption[]): string {
  const key = id || 'dsh'
  return options?.find(option => option.id === key)?.label ?? KNOWN_HARNESS_LABELS[key] ?? key
}
/** Compact live busyness pill for one Harness, shared by Execution settings and the retry Harness picker. */
export function harnessLoadBadge(load: HarnessLoad | undefined, t: T): { label: string; tone?: 'warning'; title: string } | undefined {
  if (!load || (!load.running && !load.queued && !load.throttled)) return undefined
  const title = t('harnessLoadTitle', { running: load.running, queued: load.queued, throttled: load.throttled, score: load.score })
  if (load.throttled > 0) return { label: t('harnessBusyThrottled'), tone: 'warning', title }
  if (load.running > 0) return { label: t('harnessBusyRunning', { count: load.running }), title }
  return { label: t('harnessBusyQueued', { count: load.queued }), title }
}
/** Compact badge showing which Harness executes a Ticket or Assignment. */
export function HarnessBadge({ harness }: { harness: string | undefined }) {
  const { t } = usePanel()
  const { state } = usePanelData()
  const id = harness || 'dsh'
  const label = harnessLabel(id, state?.harnesses)
  const title = t('ticketHarnessBadgeTitle', { harness: label })
  return <span className="dt-harness-badge" data-harness={id} title={title} aria-label={title}>
    <Icon name="cpu" size={11} /><span>{label}</span>
  </span>
}
/** Retry button with a confirmation modal that allows re-selecting the target Harness for dispatch. */
export function RetryButton({ ticket, onRetried }: {
  ticket: { id: string; title: string; harness?: string }
  onRetried: () => Promise<unknown>
}) {
  const { t, call } = usePanel()
  const { state } = usePanelData()
  const current = ticket.harness || 'dsh'
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(current)
  const [fetched, setFetched] = useState<readonly HarnessOption[]>()
  useEffect(() => {
    if (!open) return
    setSelected(current)
    let active = true
    void call('GET harnesses').then(list => {
      if (!active) return
      setFetched(list)
      if (!list.some(option => option.id === current) && list.length > 0) {
        setSelected(prev => prev === current ? list[0]!.id : prev)
      }
    }).catch(() => {})
    return () => { active = false }
  }, [open, current, call])
  const offered = fetched ?? (state?.harnesses?.length ? state.harnesses : undefined)
  const options: { id: string; label: string; available: boolean }[] = [
    ...(offered ?? []).map(option => ({ ...option, available: true })),
    ...(!offered || !offered.some(option => option.id === current)
      ? [{ id: current, label: offered ? t('harnessUnavailableOption', { name: harnessLabel(current) }) : harnessLabel(current), available: !offered }]
      : []),
  ]
  const canConfirm = options.some(option => option.id === selected && option.available)
  const confirm = useAction(async () => {
    await call('POST tickets/:id/retry', { id: ticket.id, body: selected !== current ? { harness: selected } : {} })
    await onRetried()
  })
  const byHarness = state?.load.byHarness ?? {}
  return <>
    <Button variant="outline" size="sm" icon={<Icon name="refresh" size={14} />} onClick={() => setOpen(true)}>{t('retry')}</Button>
    <Modal open={open} onClose={() => setOpen(false)} className="dt-retry-modal" title={t('retryTitle')} closeLabel={t('close')}
      description={t('retryConfirm', { title: ticket.title })}
      footer={<>
        <Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button>
        <Button variant="primary" disabled={confirm.busy || !canConfirm}
          onClick={() => { void confirm.run().then(done => { if (done) setOpen(false) }) }}>{t('confirm')}</Button>
      </>}>
      <div className="dt-retry-picker">
        <span className="dt-field-head">{t('retryHarness')}</span>
        <div role="radiogroup" aria-label={t('retryHarness')} className="dt-harness-list">
          {options.map(option => {
            const checked = selected === option.id
            const badge = harnessLoadBadge(byHarness[option.id], t)
            return <button key={option.id} type="button" role="radio" aria-checked={checked} disabled={!option.available}
              className="dt-harness-item" title={badge?.title} onClick={() => setSelected(option.id)}>
              <span className="dt-harness-radio" aria-hidden="true" />
              <span>{option.label}</span>
              {option.id === current && <span className="dt-harness-current">{t('retryHarnessCurrent')}</span>}
              {badge && <span className="dt-harness-load" data-tone={badge.tone}>{badge.label}</span>}
            </button>
          })}
        </div>
        {selected !== current && <Hint>{t('retryHarnessSwitchHint')}</Hint>}
      </div>
    </Modal>
  </>
}

export function ConfirmButton({ label, title, message, onConfirm, variant = 'ghost', icon }: {
  label: string; title: string; message: string; onConfirm: () => Promise<unknown>; variant?: 'ghost' | 'outline'; icon?: IconName
}) {
  const { t } = usePanel()
  const [open, setOpen] = useState(false)
  const confirm = useAction(onConfirm)
  return <>
    <Button variant={variant} size="sm" icon={icon && <Icon name={icon} size={14} />} onClick={() => setOpen(true)}>{label}</Button>
    <Modal open={open} onClose={() => setOpen(false)} title={title} closeLabel={t('close')} description={message}
      footer={<>
        <Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button>
        <Button variant="primary" disabled={confirm.busy}
          onClick={() => { void confirm.run().then(done => { if (done) setOpen(false) }) }}>{t('confirm')}</Button>
      </>} />
  </>
}
export function SessionButton({ sessionId, label,
  variant = 'ghost' }: { sessionId: string; label?: string; variant?: 'ghost' | 'outline' }) {
  const { t, openSession, notify } = usePanel()
  return <Button variant={variant} size="sm" icon={<Icon name="session" size={14} />}
    onClick={() => { openSession(sessionId).catch(error => notify(errorText(error))) }}>{label ?? t('openSession')}</Button>
}
export function ExternalLink({ href, children, icon = 'external' }: { href: string; children: ReactNode; icon?: IconName }) {
  return <a className="dt-inline-link dt-icon-link" href={href} {...external}><Icon name={icon} size={13} />{children}</a>
}
export function ActionLink({ href, children, icon = 'external' }: { href: string; children: ReactNode; icon?: IconName }) {
  return <a className="dt-btn dt-btn-outline dt-btn-sm" href={href} {...external}><span className="dt-btn-icon"><Icon name={icon}
    size={14} /></span>{children}</a>
}
export function StageMark({ state, icon, label }: { state: DotState; icon: IconName; label: string }) {
  return <span className="dt-stage" data-state={state}>{state === 'ongoing' ? <StateDot state="ongoing" /> : <Icon name={icon}
    size={14} />}{label}</span>
}
export function LoadState({ error, loading }: { error?: Error | undefined; loading: boolean }) {
  const { t } = usePanel()
  if (error) return <p className="dt-error" role="alert">{error.message}</p>
  return loading ? <Hint>{t('loading')}</Hint> : null
}
export function LoadMore({ onMore }: { onMore: () => void }) {
  const { t } = usePanel()
  return <Button variant="outline" size="sm" icon={<Icon name="chevron-down" size={14} />} onClick={onMore}>{t('loadMore')}</Button>
}

export function StatusHead({ hint, settings }: { hint: string; settings?: SettingsGroup }) {
  const { t, navigate } = usePanel()
  return <div className="dt-status-head">
    <h2 className="dt-status-title">{t('statusTitle')}<InfoTip text={hint} /></h2>
    {settings && <Button variant="ghost" size="sm" icon={<Icon name="settings" />}
      onClick={() => navigate(settingsRoute(settings))}>{t('tab.settings')}</Button>}
  </div>
}
export function PageHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const { back, backLabel } = usePanel()
  return <div className="dt-page-head">
    <Button variant="ghost" size="sm" icon={<Icon name="chevron-left" />} onClick={back}>{backLabel}</Button>
    <div className="dt-page-title"><h2>{title}</h2>{children && <span className="dt-actions">{children}</span>}</div>
  </div>
}
/** Trigger a host setup re-check and restart, prompting for confirmation when running Assignments would be interrupted. */
export function CheckSetupButton() {
  const { t, call, notify, restart } = usePanel()
  const { running } = usePanelData()
  const check = async () => { await call('POST setup/check'); notify(t('setupChecking')); restart() }
  const action = useAction(check)
  if (running > 0) {
    const message = t('setupCheckInterrupts', { count: running })
    return <ConfirmButton variant="outline" icon="refresh" label={t('setupCheck')} title={t('setupCheck')} message={message}
      onConfirm={check} />
  }
  const icon = <Icon name="refresh" size={14} />
  return <Button variant="outline" size="sm" icon={icon} disabled={action.busy}
    onClick={() => { void action.run() }}>{t('setupCheck')}</Button>
}
