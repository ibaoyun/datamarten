/** One selectable LLM route exposed to the editor. */
export interface ModelOption {
  provider: string
  id: string
  name: string
  description?: string
  /** Accepted input modalities, for example ['text','image']. */
  inputModalities?: string[]
  /** Selectable reasoning efforts for this model. */
  reasoningEfforts?: Array<{ id: string; name: string; description?: string }>
  defaultReasoningEffort?: string
}

/** Supplies provider/model choices without importing an LLM implementation. */
export interface ModelCatalog {
  list(): Promise<ModelOption[]>
}
