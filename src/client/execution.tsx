/** Execution status view (active Tickets and pause control) and Execution settings group (Executor capacity and workspace environment). */
import { useRef, useState } from 'react'
import { TICKET_FILTERS, type TicketFilter } from '../app/api.ts'
import type { HarnessLoad } from '../executor/harness-load.ts'
import { LIMITS } from '../limits.ts'
import { usePoll, type SettingsView, type SourceView, type StateView } from './api.ts'
import { DisclosureRow, Icon, InfoTip, Input, Pill } from './controls.tsx'
import { SaveBar } from './draft.tsx'
import { usePanel, usePanelData } from './provider.tsx'
import { TicketLine } from './rows.tsx'
import { ConfigHistory, Field, Fields, ModelField, numberOf, useBlockDraft, useSettings } from './settings-kit.tsx'
import { localized } from './text.ts'
import { HarnessModelField } from './harness-model.tsx'
import { ConfirmButton, Hint, LabelValue, LoadMore, LoadState, Section, StatusHead } from './widgets.tsx'

export function ExecutionStatus({ filter: current, state, reload }: {
  filter: TicketFilter; state: StateView; reload: () => Promise<void>
}) {
  const { t, call, navigate } = usePanel()
  const [limit, setLimit] = useState(20)
  const { data, error, reload: reloadTickets } = usePoll(() => call('GET tickets', { query: { state: current, limit } }), [current, limit])
  const { paused, load: { maxWorkers } } = state
  // Pausing uses its own block revision so toggling pause does not invalidate an open Execution settings draft.
  const pause = async () => { await call('POST executor/pause', { body: { paused: !paused } }); await reload() }
  const status = state.setup.problem ? { tone: 'warning', label: t('executorWaitingSetup') } : paused ? { tone: 'warning',
    label: t('processingPaused') }
    : { tone: 'ongoing', label: t('executorRunning') }
  const action = paused ? 'resumeProcessing' : 'pauseProcessing'
  return <>
    <StatusHead hint={t('executionStatusIntro')} settings="execution" />
    <div className="dt-row-meta dt-status-line">
      <span className="dt-status-text" data-state={status.tone}>{status.label}</span>
      {!state.setup.problem && <>
        <LabelValue label={t('executingLabel')}
          value={`${state.load.running} / ${maxWorkers}`} /><LabelValue label={t('queuedLabel')} value={state.load.queued} />
      </>}
      <ConfirmButton variant="outline" icon={paused ? 'play' : 'pause'} label={t(action)} title={t(action)} message={t(paused
        ? 'resumeProcessingConfirm' : 'pauseProcessingConfirm')}
        onConfirm={pause} />
    </div>
    <div className="dt-filters">
      {TICKET_FILTERS.map(value => <Pill key={value} active={current === value}
        onClick={() => { setLimit(20); navigate({ page: 'execution', query: value === 'open' ? {} : { filter: value } },
          true) }}>{t(`ticketFilter.${value}`)}</Pill>)}
    </div>
    {current === 'idle' && <Hint>{t('idleHint')}</Hint>}
    <LoadState error={error} loading={!data} />
    {data && (data.items.length ? <ul className="dt-list">{data.items.map(ticket => ticket.stage === 'person'
      ? <TicketLine key={ticket.id} ticket={ticket} question
        onChanged={reloadTickets} /> : <TicketLine key={ticket.id} ticket={ticket} />)}</ul> : <Hint>{t('none')}</Hint>)}
    {data?.next_offset != null && <LoadMore onMore={() => setLimit(limit + 20)} />}
  </>
}

const firstSentence = (text: string): string => /^[^。；;.]*(?:[。；;]|\.(?=\s|$))?/.exec(text)?.[0] ?? text
function EnvironmentVariables({ groups, sources,
  onPick }: { groups: SettingsView['environment']['variables']; sources: SourceView[]; onPick: (key: string) => void }) {
  const { t } = usePanel()
  const [open, setOpen] = useState(false)
  const owner = (id: string) => id === 'executor' ? t('term.executor') : localized(t, sources.find(source => source.id === id)?.title ?? id)
  const count = groups.reduce((sum, group) => sum + group.variables.length, 0)
  return <DisclosureRow icon={<Icon name="hash" />} title={<>{t('environmentVariables')} <span className="dt-count">{count}</span></>}
    open={open} onToggle={() => setOpen(!open)}>
    <div className="dt-disclosure-body">
      <Hint>{t('environmentPick')}</Hint>
      <table className="dt-table">
        <thead><tr><th>{t('environmentKey')}</th><th>{t('environmentDescription')}</th><th>{t('environmentOwner')}</th></tr></thead>
        <tbody>{groups.flatMap(group => group.variables.map(variable => <tr key={variable.key}>
          <td><button type="button" className="dt-textlink dt-mono" onClick={() => onPick(variable.key)}>{variable.key}</button></td>
          <td title={localized(t, variable.description)}>{firstSentence(localized(t, variable.description))}</td>
          <td>{owner(group.owner)}{!group.enabled && <span className="dt-hint"> · {t('sourceOff')}</span>}</td>
        </tr>))}</tbody>
      </table>
    </div>
  </DisclosureRow>
}
function harnessBadge(load: HarnessLoad | undefined, t: ReturnType<typeof usePanel>['t']): { label: string; tone?: 'warning'; title: string } | undefined {
  if (!load || (!load.running && !load.queued && !load.throttled)) return undefined
  const title = t('harnessLoadTitle', { running: load.running, queued: load.queued, throttled: load.throttled, score: load.score })
  if (load.throttled > 0) return { label: t('harnessBusyThrottled'), tone: 'warning', title }
  if (load.running > 0) return { label: t('harnessBusyRunning', { count: load.running }), title }
  return { label: t('harnessBusyQueued', { count: load.queued }), title }
}
const selectedHarnesses = (executor: { harness: string; harnesses?: string[] }): string[] =>
  executor.harnesses?.length ? executor.harnesses : [executor.harness]
export function ExecutionSettings() {
  const { t, call } = usePanel()
  const { state } = usePanelData()
  // The Harness Provider says which Harnesses run workers; polled, so one installed meanwhile shows up.
  const { data: harnesses } = usePoll(() => call('GET harnesses'), [], 60_000)
  const { blocks, environment, sources } = useSettings().settings
  // Keep raw user text (such as separators between blocked commands) in the draft and parse only on save.
  const executor = blocks.executor.value
  const saved = { ...executor, harnesses: selectedHarnesses(executor), maxWorkers: String(executor.maxWorkers),
    blockedCommands: executor.blockedCommands.join(' ') }
  const draft = useBlockDraft('executor', saved, blocks.executor.revision, value => {
    const picked = value.harnesses.length ? value.harnesses : [value.harness]
    const { harnesses: _harnesses, ...rest } = value
    return { ...rest, harness: picked[0]!, ...(picked.length > 1 ? { harnesses: picked } : {}),
      maxWorkers: numberOf(value.maxWorkers), blockedCommands: value.blockedCommands.split(/[\s,]+/).filter(Boolean) }
  })
  const value = draft.value
  const selected = value.harnesses.length ? value.harnesses : [value.harness]
  const [editingHarness, setEditingHarness] = useState(selected[0]!)
  const activeHarness = selected.includes(editingHarness) ? editingHarness : selected[0]!
  const edit = (next: Partial<typeof value>) => draft.edit({ ...value, ...next })
  const prepare = useRef<HTMLTextAreaElement>(null)
  const insert = (key: string) => {
    const field = prepare.current
    const at = field?.selectionStart ?? value.prepare.length, to = field?.selectionEnd ?? at
    edit({ prepare: `${value.prepare.slice(0, at)}"$${key}"${value.prepare.slice(to)}` })
    requestAnimationFrame(() => { field?.focus(); const caret = at + key.length + 3; field?.setSelectionRange(caret, caret) })
  }
  // Keep any saved Harness the Provider no longer offers visible so the panel never swaps it silently.
  const options = [
    ...(harnesses ?? []).map(({ id, label }) => ({ id, label })),
    ...selected.filter(id => !harnesses?.some(option => option.id === id))
      .map(id => ({ id, label: harnesses ? t('harnessUnavailableOption', { name: id }) : id })),
  ]
  const labelOf = (id: string) => options.find(option => option.id === id)?.label ?? id
  const toggleHarness = (id: string) => {
    if (selected.includes(id)) {
      if (selected.length <= 1) return
      const next = selected.filter(item => item !== id)
      edit({ harness: next[0]!, harnesses: next })
      if (activeHarness === id) setEditingHarness(next[0]!)
      return
    }
    const next = [...selected, id]
    edit({ harness: next[0]!, harnesses: next })
    setEditingHarness(id)
  }
  const byHarness = state?.load.byHarness ?? {}
  return <div className="dt-form">
    <form className="dt-form" onSubmit={event => { void draft.submit(event) }}>
      <Fields disabled={draft.busy}>
        <div className="dt-form dt-block">
          <h2 className="dt-block-title">{t('term.executor')}<InfoTip text={t('executorIntro')} /></h2>
          <Field label={t('executorHarness')} hint={t('executorHarnessHint')}
            note={selected.length > 1 ? t('executorHarnessMultiHint', { count: selected.length }) : undefined}>
            <div role="group" aria-label={t('executorHarness')} className="dt-harness-list">
              {options.map(option => {
                const checked = selected.includes(option.id)
                const last = checked && selected.length === 1
                const badge = harnessBadge(byHarness[option.id], t)
                const title = [badge?.title, last ? t('executorHarnessLastOne') : undefined].filter(Boolean).join(' · ') || undefined
                return <button key={option.id} type="button" role="checkbox" aria-checked={checked} aria-disabled={last || undefined}
                  className="dt-harness-item" title={title} onClick={() => toggleHarness(option.id)}>
                  <span className="dt-harness-check" aria-hidden="true">{checked && <Icon name="check" size={11} />}</span>
                  <span>{option.label}</span>
                  {badge && <span className="dt-harness-load" data-tone={badge.tone}>{badge.label}</span>}
                </button>
              })}
            </div>
          </Field>
          <Section title={t('executorModel')} hint={activeHarness === 'dsh' ? t('executorModelHint') : undefined}>
            {selected.length > 1 && <div role="tablist" aria-label={t('executorModel')} className="dt-subtabs dt-row-tabs">
              {selected.map(id => <button key={id} type="button" role="tab" aria-selected={id === activeHarness} className="dt-subtab"
                onClick={() => setEditingHarness(id)}>{labelOf(id)}</button>)}
            </div>}
            {activeHarness === 'dsh' ? <ModelField id="dt-worker-model" value={value.model} onChange={model => edit({ model })} />
              : <HarnessModelField key={activeHarness} harness={activeHarness} value={value.harnessModels?.[activeHarness] ?? {}}
                  onChange={selection => edit({ harnessModels: { ...value.harnessModels, [activeHarness]: selection } })} />}
          </Section>
          <Field label={t('maxWorkers')} hint={t('maxWorkersHint')}>
            <Input type="number" min={LIMITS.maxWorkers.min} max={LIMITS.maxWorkers.max} required value={value.maxWorkers}
              onChange={event => edit({ maxWorkers: event.target.value })} />
          </Field>
        </div>
        <div className="dt-form dt-block">
          <h2 className="dt-block-title">{t('term.environment')}<InfoTip text={t('environmentIntro')} /></h2>
          <Field label={t('executionDirectory')} hint={t('executionDirectoryHint')} note={value.directory ? undefined
            : t('executionDirectoryDefault', { root: environment.root })}>
            <Input className="dt-mono" value={value.directory} placeholder={t('executionDirectoryEmpty')} spellCheck={false} pattern="/.*"
              onChange={event => edit({ directory: event.target.value })} />
          </Field>
          <Field label={t('prepareCommand')} hint={t('prepareCommandHint')}>
            <textarea ref={prepare} className="dt-textarea dt-mono" rows={3} maxLength={LIMITS.prepareCommand} spellCheck={false}
              placeholder={t('prepareCommandEmpty')} value={value.prepare}
              onChange={event => edit({ prepare: event.target.value })} />
          </Field>
          <EnvironmentVariables groups={environment.variables} sources={sources} onPick={insert} />
          <Field label={t('blockedCommands')} hint={t('blockedCommandsHint')}>
            <Input className="dt-mono" value={value.blockedCommands} placeholder={t('blockedCommandsNone')} spellCheck={false}
              onChange={event => edit({ blockedCommands: event.target.value })} />
          </Field>
        </div>
      </Fields>
      <SaveBar {...draft} onDiscard={draft.discard} />
    </form>
    <ConfigHistory blocks={['executor', 'pause']} />
  </div>
}
