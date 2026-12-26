/** Harness-backed provider/model catalog for the DataMarten editor. */

import type { ModelCatalog, ModelOption } from '@datamarten/adapter-standalone'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'

export class HarnessModelCatalog implements ModelCatalog {
  constructor(private readonly ctx: Context) {}

  async list(): Promise<ModelOption[]> {
    const llm = this.ctx.llm as unknown as {
      listProviders(): Array<{ id: string; name: string }>
      listModels(
        provider: string,
      ): Promise<
        Array<{
          id: string
          name: string
          description?: string
          inputModalities?: readonly string[]
        }>
      >
      resolveModel(
        provider: string,
        model: string,
      ): Promise<{
        inputModalities?: readonly string[]
        reasoning?: {
          efforts: Array<{ id: string; name: string; description?: string }>
          defaultEffort?: string
        }
      }>
    }
    const result: ModelOption[] = []
    for (const provider of llm.listProviders()) {
      let models: Array<{
        id: string
        name: string
        description?: string
        inputModalities?: readonly string[]
      }> = []
      try {
        models = await llm.listModels(provider.id)
      } catch {
        continue
      }
      for (const model of models) {
        let exact:
          | {
              inputModalities?: readonly string[]
              reasoning?: {
                efforts: Array<{
                  id: string
                  name: string
                  description?: string
                }>
                defaultEffort?: string
              }
            }
          | undefined
        try {
          exact = await llm.resolveModel(provider.id, model.id)
        } catch {
          exact = undefined
        }
        const modalities = exact?.inputModalities ?? model.inputModalities
        result.push({
          provider: provider.id,
          id: model.id,
          name: model.name,
          ...(model.description !== undefined
            ? { description: model.description }
            : {}),
          ...(modalities !== undefined
            ? { inputModalities: [...modalities] }
            : {}),
          ...(exact?.reasoning !== undefined
            ? {
                reasoningEfforts: exact.reasoning.efforts.map((effort) => ({
                  id: effort.id,
                  name: effort.name,
                  ...(effort.description !== undefined
                    ? { description: effort.description }
                    : {}),
                })),
                ...(exact.reasoning.defaultEffort !== undefined
                  ? { defaultReasoningEffort: exact.reasoning.defaultEffort }
                  : {}),
              }
            : {}),
        })
      }
    }
    return result
  }
}
