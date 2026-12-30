/**
 * @datamarten/catalog
 *
 * Read-only capability catalog over `NodeType` definitions. The catalog is the
 * planner-facing view: compact summaries for selection, details on demand, and
 * a text projection for prompts.
 */

import {
  CapabilityDefinition,
  nodeInputSlots,
  nodeOutputSlots,
  type NodeExample,
  type NodeSideEffect,
  type NodeSlotSpec,
  type NodeType,
  type ParamFieldSpec,
  type ParamTreeSpec,
} from '@datamarten/core'

/** Anything that can enumerate capability definitions. */
export interface CapabilitySource {
  list(): NodeType[]
  get(typeKey: string): NodeType | undefined
  /** Structured definitions when the source owns them (for example a registry). */
  listDefinitions?(): readonly CapabilityDefinition[]
  /** Monotonic source revision, when available. */
  readonly revision?: number
}

/** Compact catalog entry for planning and search. */
export interface CapabilitySummary {
  typeKey: string
  title: string
  description: string
  version: number
  tags: string[]
  sideEffects: NodeSideEffect[]
  deprecated: boolean
  category?: string
  subcategory?: string
}

/** Full capability detail, fetched after a summary is selected. */
export interface CapabilityDetail extends CapabilitySummary {
  input: ParamTreeSpec
  output: ParamTreeSpec
  inputSlots: NodeSlotSpec[]
  outputSlots: NodeSlotSpec[]
  properties?: ParamTreeSpec
  whenToUse?: string
  whenNotToUse?: string
  examples: NodeExample[]
  idempotent?: boolean
  retryable?: boolean
  permissions: string[]
}

/** Search filters. */
export interface CapabilitySearchQuery {
  /** Free text matched against key, title, description, tags and guidance. */
  text?: string
  /** Every listed tag must be present (case-insensitive). */
  tags?: string[]
  /** Exact category match (case-insensitive). */
  category?: string
  /** Exact second-level group inside a category (case-insensitive). */
  subcategory?: string
  /** Include deprecated capabilities. Defaults to false. */
  includeDeprecated?: boolean
  /** Maximum results. Defaults to 50. */
  limit?: number
}

/** Compact count of one second-level group. */
export interface CapabilitySubgroupSummary {
  category: string
  subcategory?: string
  count: number
}

/** Compact directory entry for one top-level category. */
export interface CapabilityGroupSummary {
  category: string
  count: number
  subcategories: CapabilitySubgroupSummary[]
}

/** Read-only capability catalog. */
export class CapabilityCatalog {
  constructor(private readonly source: CapabilitySource) {}

  /** All non-deprecated capabilities, ordered by type key. */
  list(): CapabilitySummary[] {
    return this.source
      .list()
      .filter((type) => type.deprecated !== true)
      .sort((a, b) => a.typeKey.localeCompare(b.typeKey))
      .map(toSummary)
  }

  /**
   * Compact category/subcategory directory. AI clients can inspect this
   * small projection first, then load only the selected subgroup via
   * `search({ category, subcategory })`.
   */
  groups(): CapabilityGroupSummary[] {
    const byCategory = new Map<
      string,
      { count: number; subcategories: Map<string, number> }
    >()
    for (const type of this.source.list()) {
      if (type.deprecated === true) continue
      const category = type.category ?? 'other'
      const entry =
        byCategory.get(category) ??
        { count: 0, subcategories: new Map<string, number>() }
      entry.count += 1
      const subcategory = type.subcategory ?? 'general'
      entry.subcategories.set(
        subcategory,
        (entry.subcategories.get(subcategory) ?? 0) + 1,
      )
      byCategory.set(category, entry)
    }
    return [...byCategory.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([category, entry]) => ({
        category,
        count: entry.count,
        subcategories: [...entry.subcategories.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([subcategory, count]) => ({
            category,
            subcategory,
            count,
          })),
      }))
  }

  /** Fetch one capability detail. */
  get(typeKey: string): CapabilityDetail | undefined {
    const type = this.source.get(typeKey)
    return type == null ? undefined : toDetail(type)
  }

  /** Fetch one capability detail or throw. */
  require(typeKey: string): CapabilityDetail {
    const detail = this.get(typeKey)
    if (detail == null) {
      throw new Error(`capability "${typeKey}" is not registered`)
    }
    return detail
  }

  /** Search capabilities by text, tags and category. */
  search(query: CapabilitySearchQuery = {}): CapabilitySummary[] {
    const text = query.text?.trim() ?? ''
    const tokens = tokenize(text)
    const requiredTags = (query.tags ?? []).map((tag) => tag.toLowerCase())
    const category = query.category?.toLowerCase()
    const subcategory = query.subcategory?.toLowerCase()
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 200)

    // ASCII queries keep the precise "every term must match" rule. Queries
    // containing CJK n-grams rank candidates by coverage instead, because a
    // natural-language sentence rarely shares every bigram with one capability.
    const requireAll = tokens.length > 0 && tokens.every(isAsciiToken)

    const matches: Array<{
      summary: CapabilitySummary
      score: number
      matched: number
    }> = []
    for (const type of this.source.list()) {
      if (type.deprecated === true && query.includeDeprecated !== true) {
        continue
      }
      if (category != null && type.category?.toLowerCase() !== category) {
        continue
      }
      if (
        subcategory != null &&
        (type.subcategory ?? 'general').toLowerCase() !== subcategory
      ) {
        continue
      }
      const tags = new Set((type.tags ?? []).map((tag) => tag.toLowerCase()))
      if (requiredTags.some((tag) => !tags.has(tag))) continue

      const result = scoreType(type, tokens)
      if (tokens.length > 0 && result.matched === 0) continue
      matches.push({
        summary: toSummary(type),
        // Coverage keeps a broad Chinese sentence from ranking a one-bigram
        // match above a capability that matched several concepts.
        score: result.score + result.matched * 2,
        matched: result.matched,
      })
    }

    const exactMatches = requireAll
      ? matches.filter((match) => match.matched === tokens.length)
      : matches
    // A natural-language ASCII sentence often shares only some terms with the
    // right capability. Keep the precise all-terms rule when it produces
    // results, but fall back to coverage instead of returning nothing.
    const selected = requireAll && exactMatches.length === 0
      ? matches
      : exactMatches
    return selected
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.summary.typeKey.localeCompare(b.summary.typeKey),
      )
      .slice(0, limit)
      .map((match) => match.summary)
  }

  /**
   * Render a capability as prompt-friendly text: identity, guidance, parameter
   * fields and examples. Useful for the planner's detail step.
   */
  describe(typeKey: string): string {
    return describeType(this.require(typeKey))
  }

  /** Create an immutable snapshot pinned to the current definitions. */
  snapshot(): CapabilitySnapshot {
    const source = this.source
    const definitions =
      typeof source.listDefinitions === 'function'
        ? source.listDefinitions()
        : source.list().map((type) => CapabilityDefinition.fromNodeType(type))
    return new CapabilitySnapshot(definitions, source.revision)
  }
}

/**
 * Immutable capability catalog snapshot.
 *
 * Search and lookup operate on a frozen definition list captured at creation
 * time, so a planning run is unaffected by later component hot reloads.
 */
export class CapabilitySnapshot extends CapabilityCatalog {
  readonly revision: string
  private readonly definitionList: readonly CapabilityDefinition[]
  private readonly definitionMap: ReadonlyMap<string, CapabilityDefinition>

  constructor(
    definitions: readonly CapabilityDefinition[],
    sourceRevision?: number | string,
  ) {
    const frozenDefinitions = Object.freeze([...definitions])
    const byKey = new Map(
      frozenDefinitions.map((definition) => [definition.typeKey, definition]),
    )
    const nodeTypes = frozenDefinitions.map((definition) =>
      definition.toNodeType(),
    )
    super({
      list: () => [...nodeTypes],
      get: (typeKey) => byKey.get(typeKey)?.toNodeType(),
      listDefinitions: () => frozenDefinitions,
    })
    this.definitionList = frozenDefinitions
    this.definitionMap = byKey
    this.revision =
      sourceRevision !== undefined
        ? `r${sourceRevision}`
        : snapshotRevision(frozenDefinitions)
  }

  /** Structured capability definitions pinned in this snapshot. */
  definitions(): readonly CapabilityDefinition[] {
    return this.definitionList
  }

  definition(typeKey: string): CapabilityDefinition | undefined {
    return this.definitionMap.get(typeKey)
  }

  override snapshot(): CapabilitySnapshot {
    return this
  }
}

function snapshotRevision(
  definitions: readonly CapabilityDefinition[],
): string {
  let hash = 2166136261
  const hashText = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index)
      hash = Math.imul(hash, 16777619)
    }
  }
  for (const definition of definitions) {
    hashText(JSON.stringify(definition.toNodeType()))
  }
  return `h${(hash >>> 0).toString(16)}`
}

function toSummary(type: NodeType): CapabilitySummary {
  return {
    typeKey: type.typeKey,
    title: type.title,
    description: type.description,
    version: type.version,
    tags: type.tags ?? [],
    sideEffects: type.sideEffects ?? [],
    deprecated: type.deprecated ?? false,
    ...(type.category !== undefined ? { category: type.category } : {}),
    ...(type.subcategory !== undefined
      ? { subcategory: type.subcategory }
      : {}),
  }
}

function toDetail(type: NodeType): CapabilityDetail {
  return {
    ...toSummary(type),
    input: type.input,
    output: type.output,
    inputSlots: [...nodeInputSlots(type)],
    outputSlots: [...nodeOutputSlots(type)],
    examples: type.examples ?? [],
    permissions: type.permissions ?? [],
    ...(type.properties !== undefined
      ? { properties: type.properties }
      : {}),
    ...(type.whenToUse !== undefined ? { whenToUse: type.whenToUse } : {}),
    ...(type.whenNotToUse !== undefined
      ? { whenNotToUse: type.whenNotToUse }
      : {}),
    ...(type.idempotent !== undefined
      ? { idempotent: type.idempotent }
      : {}),
    ...(type.retryable !== undefined ? { retryable: type.retryable } : {}),
  }
}

function tokenize(text: string): string[] {
  if (text === '') return []
  const tokens = new Set<string>()
  for (const chunk of text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((token) => token.length > 0)) {
    tokens.add(chunk)
    if (!/\p{Script=Han}/u.test(chunk)) continue
    // No segmenter dependency: character bigrams are a cheap, predictable
    // approximation for Chinese phrase matching.
    for (let index = 0; index + 1 < chunk.length; index += 1) {
      tokens.add(chunk.slice(index, index + 2))
    }
  }
  return [...tokens]
}

function isAsciiToken(token: string): boolean {
  return /^[a-z0-9_-]+$/u.test(token)
}

function scoreType(
  type: NodeType,
  tokens: string[],
): { score: number; matched: number } {
  if (tokens.length === 0) return { score: 1, matched: 0 }

  const key = type.typeKey.toLowerCase()
  const title = type.title.toLowerCase()
  const description = type.description.toLowerCase()
  const category = type.category?.toLowerCase() ?? ''
  const subcategory = type.subcategory?.toLowerCase() ?? ''
  const tags = (type.tags ?? []).map((tag) => tag.toLowerCase())
  const whenToUse = type.whenToUse?.toLowerCase() ?? ''
  const whenNotToUse = type.whenNotToUse?.toLowerCase() ?? ''
  const exampleText = (type.examples ?? [])
    .map((example) =>
      [example.title, example.description ?? ''].join(' ').toLowerCase(),
    )
    .join(' ')
  const fields = [
    ...paramFieldText(type.input.fields),
    ...paramFieldText(type.output.fields),
  ].join(' ')
  const sideEffects = (type.sideEffects ?? []).join(' ')

  let score = 0
  let matched = 0
  for (const token of tokens) {
    let tokenScore = 0
    if (key === token) tokenScore += 20
    else if (key.includes(token)) tokenScore += 8
    if (title.includes(token)) tokenScore += 6
    if (tags.includes(token)) tokenScore += 5
    else if (tags.some((tag) => tag.includes(token))) tokenScore += 3
    if (category.includes(token)) tokenScore += 3
    if (subcategory.includes(token)) tokenScore += 4
    if (description.includes(token)) tokenScore += 2
    if (whenToUse.includes(token)) tokenScore += 2
    if (whenNotToUse.includes(token)) tokenScore += 1
    if (exampleText.includes(token)) tokenScore += 2
    if (fields.includes(token)) tokenScore += 2
    if (sideEffects.includes(token)) tokenScore += 1
    if (tokenScore > 0) {
      matched += 1
      score += tokenScore
    }
  }
  return { score, matched }
}

function paramFieldText(fields: readonly ParamFieldSpec[]): string[] {
  const text: string[] = []
  for (const field of fields) {
    text.push(
      `${field.name} ${field.description ?? ''} ${field.valueType}`.toLowerCase(),
    )
    if (field.children !== undefined) {
      text.push(...paramFieldText(field.children))
    }
  }
  return text
}

function describeType(type: NodeType): string {
  const lines: string[] = [
    `${type.typeKey} — ${type.title}`,
    type.description,
  ]
  if (type.category !== undefined) {
    lines.push(
      `Group: ${type.category}${type.subcategory !== undefined ? `/${type.subcategory}` : ''}`,
    )
  }
  if (type.whenToUse != null) lines.push(`When to use: ${type.whenToUse}`)
  if (type.whenNotToUse != null) {
    lines.push(`When not to use: ${type.whenNotToUse}`)
  }
  lines.push(`Input: ${describeFields(type.input.fields)}`)
  lines.push(`Output: ${describeFields(type.output.fields)}`)
  if (type.properties != null) {
    lines.push(`Properties: ${describeFields(type.properties.fields)}`)
  }
  if (type.sideEffects != null && type.sideEffects.length > 0) {
    lines.push(`Side effects: ${type.sideEffects.join(', ')}`)
  }
  if (type.tags != null && type.tags.length > 0) {
    lines.push(`Tags: ${type.tags.join(', ')}`)
  }
  for (const example of type.examples ?? []) {
    lines.push(`Example: ${example.title}`)
    if (example.input != null) {
      lines.push(`  input: ${JSON.stringify(example.input)}`)
    }
    if (example.properties != null) {
      lines.push(`  properties: ${JSON.stringify(example.properties)}`)
    }
  }
  return lines.join('\n')
}

function describeFields(fields: ParamFieldSpec[]): string {
  if (fields.length === 0) return '(none)'
  return fields
    .map((field) => {
      const required = field.required === true ? '!' : ''
      const children =
        field.children != null && field.children.length > 0
          ? `{${describeFields(field.children)}}`
          : ''
      const details: string[] = []
      if (field.title !== undefined && field.title.trim() !== '') {
        details.push(field.title)
      }
      if (field.options !== undefined && field.options.length > 0) {
        details.push(`options=${field.options.join('|')}`)
      }
      if (field.defaultValue !== undefined) {
        details.push(`default=${JSON.stringify(field.defaultValue)}`)
      }
      if (field.description !== undefined && field.description.trim() !== '') {
        details.push(field.description)
      }
      return `${field.name}:${field.valueType}${required}${children}${
        details.length > 0 ? ` [${details.join('; ')}]` : ''
      }`
    })
    .join(', ')
}
