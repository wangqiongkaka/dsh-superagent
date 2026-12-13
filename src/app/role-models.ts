/** Resolves and applies per-role models on managed DSH sessions without mutating the global DSH default. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { RoleModel } from '../policy.ts'

async function resolveDefaultRoleModel(ctx: Context): Promise<ModelSelection | undefined> {
  const defaultService = (ctx as { agentDefaultModel?: { currentSelection?: () => ModelSelection | undefined } }).agentDefaultModel
  const current = defaultService?.currentSelection?.()
  return current ? resolveRoleModel(ctx, current) : undefined
}

async function applySelection(ctx: Context, agent: Agent, selected: ModelSelection): Promise<void> {
  // Not sessionController.selectModel, which also saves the global DSH default; DSH 0.3 routes the next step and adds the switch notice itself.
  agent.model.select(selected)
  await ctx.sessionPersistence.flush()
}

/** Resolve a configured route through the live provider; catalog membership is not a restriction. */
export async function resolveRoleModel(ctx: Context, model: RoleModel): Promise<ModelSelection> {
  const value = await ctx.llm.resolveCallConfig({ provider: model.provider, model: model.model,
    ...(model.reasoningEffort ? { reasoningEffort: ReasoningEffortId(model.reasoningEffort) } : {}) })
  return { provider: value.provider, model: value.model, ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort } : {}) }
}

/** Seed a role's configured model onto a brand-new session before its first request, leaving later manual or durable selections intact. */
export async function initializeRoleModel(ctx: Context, agent: Agent, model: RoleModel | null): Promise<void> {
  if (!model) return
  if (agent.session.requestHeader() || agent.session.snapshotEvents().some(event => event.type === 'model/selection')) return
  const selected = await resolveRoleModel(ctx, model)
  await applySelection(ctx, agent, selected)
}

/** Switch an existing session to a newly saved role model (or the current DSH default when `null`) for its next request without mutating DSH's global default. */
export async function applyRoleModel(ctx: Context, agent: Agent, model: RoleModel | null, resolved?: ModelSelection): Promise<boolean> {
  const selected = model ? (resolved ?? await resolveRoleModel(ctx, model)) : await resolveDefaultRoleModel(ctx)
  if (!selected) return false
  await applySelection(ctx, agent, selected)
  return true
}
