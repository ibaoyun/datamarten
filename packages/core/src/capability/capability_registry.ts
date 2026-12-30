import { nodeTypeSchema, type NodeType } from '../domain/node_type.ts'
import {
  CapabilityDefinition,
  isCapabilityDefinition,
} from './capability_model.ts'

/** A source that can load capability definitions into a registry. */
export interface CapabilityProvider {
  readonly id: string
  load():
    | Promise<readonly (CapabilityDefinition | NodeType)[]>
    | readonly (CapabilityDefinition | NodeType)[]
}

export type CapabilityRegistryListener = (revision: number) => void

/** Mutable capability registry; immutable snapshots are created by the catalog. */
export class CapabilityRegistry {
  private readonly definitions = new Map<string, CapabilityDefinition>()
  private readonly providers = new Map<string, CapabilityProvider>()
  private readonly providerTypeKeys = new Map<string, Set<string>>()
  private readonly listeners = new Set<CapabilityRegistryListener>()
  private revisionNumber = 0

  /** Monotonic revision incremented whenever definitions change. */
  get revision(): number {
    return this.revisionNumber
  }

  registerProvider(provider: CapabilityProvider): void {
    this.providers.set(provider.id, provider)
  }

  async refreshProviders(): Promise<void> {
    for (const provider of [...this.providers.values()]) {
      await this.refreshProvider(provider.id)
    }
  }

  async refreshProvider(providerId: string): Promise<void> {
    const provider = this.providers.get(providerId)
    if (provider === undefined) {
      throw new Error(`capability provider "${providerId}" is not registered`)
    }
    const loaded = await provider.load()
    const next = new Map<string, CapabilityDefinition>()
    for (const item of loaded) {
      const definition = normalizeDefinition(item)
      if (next.has(definition.typeKey)) {
        throw new Error(
          `provider "${providerId}" returned duplicate type "${definition.typeKey}"`,
        )
      }
      next.set(definition.typeKey, definition)
    }
    const previousKeys = this.providerTypeKeys.get(providerId) ?? new Set<string>()
    for (const typeKey of previousKeys) {
      if (!next.has(typeKey)) this.definitions.delete(typeKey)
    }
    for (const [typeKey, definition] of next) {
      this.definitions.set(typeKey, definition)
    }
    this.providerTypeKeys.set(providerId, new Set(next.keys()))
    this.bump()
  }

  /** Register a capability; duplicate keys are rejected. */
  register(type: NodeType | CapabilityDefinition): void {
    const definition = normalizeDefinition(type)
    if (this.definitions.has(definition.typeKey)) {
      throw new Error(`node type "${definition.typeKey}" is already registered`)
    }
    this.definitions.set(definition.typeKey, definition)
    this.bump()
  }

  /** Register or replace a capability (used by hot reload and tests). */
  replace(type: NodeType | CapabilityDefinition): void {
    const definition = normalizeDefinition(type)
    this.definitions.set(definition.typeKey, definition)
    this.bump()
  }

  definition(typeKey: string): CapabilityDefinition | undefined {
    return this.definitions.get(typeKey)
  }

  requireDefinition(typeKey: string): CapabilityDefinition {
    const definition = this.definitions.get(typeKey)
    if (definition == null) {
      throw new Error(`node type "${typeKey}" is not registered`)
    }
    return definition
  }

  /** Legacy NodeType view for existing command/service consumers. */
  get(typeKey: string): NodeType | undefined {
    return this.definitions.get(typeKey)?.toNodeType()
  }

  require(typeKey: string): NodeType {
    const definition = this.definitions.get(typeKey)
    if (definition == null) {
      throw new Error(`node type "${typeKey}" is not registered`)
    }
    return definition.toNodeType()
  }

  has(typeKey: string): boolean {
    return this.definitions.has(typeKey)
  }

  unregister(typeKey: string): boolean {
    const deleted = this.definitions.delete(typeKey)
    if (deleted) this.bump()
    return deleted
  }

  list(): NodeType[] {
    return [...this.definitions.values()].map((definition) =>
      definition.toNodeType(),
    )
  }

  /** Structured capability definitions for snapshots and presenters. */
  listDefinitions(): readonly CapabilityDefinition[] {
    return [...this.definitions.values()]
  }

  clear(): void {
    if (this.definitions.size === 0) return
    this.definitions.clear()
    this.providerTypeKeys.clear()
    this.bump()
  }

  /** Subscribe to definition changes; returns an unsubscribe callback. */
  subscribe(listener: CapabilityRegistryListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private bump(): void {
    this.revisionNumber += 1
    for (const listener of [...this.listeners]) listener(this.revisionNumber)
  }
}

function normalizeDefinition(
  value: CapabilityDefinition | NodeType,
): CapabilityDefinition {
  if (isCapabilityDefinition(value)) return value
  return CapabilityDefinition.fromNodeType(nodeTypeSchema.parse(value))
}

/** Backwards-compatible name for the mutable capability registry. */
export { CapabilityRegistry as NodeTypeRegistry }
