/** Provider-grouped model catalog for the panel and role-model resources; DSH 0.3 removed `sessionController.modelCatalog()`, so it is built here from `ctx.llm`. */
import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'

export interface ModelCatalogModel {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly reasoning?: { readonly efforts: readonly { id: string; name: string; description?: string }[]; readonly defaultEffort?: string }
}
export interface ModelProviderGroup { readonly id: string; readonly name: string; readonly models: readonly ModelCatalogModel[] }
export interface ModelCatalogFailure { readonly id: string; readonly name: string; readonly message: string }
export interface ModelCatalog {
  readonly default: ModelSelection
  readonly routableProviders: readonly string[]
  readonly groups: readonly ModelProviderGroup[]
  readonly failures: readonly ModelCatalogFailure[]
}

/** Same projection DSH 0.2's controller returned: non-empty provider groups plus isolated provider failures. */
export async function modelCatalog(ctx: Context): Promise<ModelCatalog> {
  const defaults = ctx.get('agentDefaultModel') as { currentSelection(): ModelSelection } | undefined
  if (!defaults) throw new Error('DSH default model service is unavailable')
  const results = await Promise.all(ctx.llm.listProviders().map(async provider => {
    try {
      const models = await Promise.all((await ctx.llm.listModels(provider.id)).map(async model => {
        const { reasoning } = await ctx.llm.resolveModelInfo(provider.id, model.id)
        return {
          id: model.id, name: model.name,
          ...model.description === undefined ? {} : { description: model.description },
          ...reasoning === undefined ? {} : { reasoning: {
            efforts: reasoning.efforts.map(({ id, name, description }) => ({ id, name, ...description === undefined ? {} : { description } })),
            ...reasoning.defaultEffort === undefined ? {} : { defaultEffort: reasoning.defaultEffort },
          } },
        }
      }))
      return { group: { id: provider.id, name: provider.name, models } }
    } catch (error) {
      return { failure: { id: provider.id, name: provider.name, message: error instanceof Error ? error.message : String(error) } }
    }
  }))
  const groups = results.flatMap(item => item.group && item.group.models.length > 0 ? [item.group] : [])
  return { default: { ...defaults.currentSelection() }, routableProviders: groups.map(group => group.id), groups,
    failures: results.flatMap(item => item.failure ? [item.failure] : []) }
}
