/**
 * Component directory manager.
 *
 * Keeps filesystem components synchronized with the live capability registry
 * and executor registries, and emits change notifications so editors and AI
 * tools can react immediately.
 */

import {
  removeParamChild,
  renameParamChild,
  type NodeMigrationOutcome,
  type CapabilityRegistry,
  type NodeUpgradeRegistry,
} from '@datamarten/core'
import {
  ComponentExecutor,
  type ComponentScriptResolver,
} from './component_executor.ts'
import {
  ComponentStore,
  componentToNodeType,
  normalizeComponentInput,
  toComponentDetail,
  toComponentSummary,
  type ComponentDetail,
  type ComponentMetadata,
  type ComponentRecord,
  type ComponentSummary,
  type ComponentWriteInput,
} from './component_store.ts'
import type { NodeExecutorRegistry } from './index.ts'

export interface ComponentChange {
  action: 'created' | 'updated' | 'deleted' | 'refreshed'
  id: string
  typeKey: string
}

export interface ComponentManagerOptions {
  directory: string
  capabilities: CapabilityRegistry
  executors?: NodeExecutorRegistry[]
  nodeUpgrades?: NodeUpgradeRegistry
  onChange?: (change: ComponentChange) => void
}

/** Own the components directory and its dynamic node capabilities. */
export class ComponentManager {
  readonly store: ComponentStore
  private records = new Map<string, ComponentRecord>()
  private byTypeKey = new Map<string, ComponentRecord>()
  private readonly registeredTypeKeys = new Set<string>()

  constructor(private readonly options: ComponentManagerOptions) {
    this.store = new ComponentStore({ directory: options.directory })
  }

  get directory(): string {
    return this.options.directory
  }

  /** Rescan the directory and sync capabilities/executors. */
  async refresh(options: { notify?: boolean } = {}): Promise<ComponentSummary[]> {
    const records = await this.store.list()
    const next = new Map<string, ComponentRecord>()
    const nextByType = new Map<string, ComponentRecord>()
    for (const record of records) {
      const nodeType = componentToNodeType(record)
      record.nodeType = nodeType
      next.set(record.id, record)
      nextByType.set(record.typeKey, record)
      this.options.capabilities.replace(nodeType)
      this.registerUpgrades(record)
      for (const registry of this.options.executors ?? []) {
        registry.replace(
          record.typeKey,
          new ComponentExecutor(
            record.typeKey,
            this.resolverFor(nextByType),
          ),
        )
      }
    }
    for (const typeKey of [...this.registeredTypeKeys]) {
      if (nextByType.has(typeKey)) continue
      this.options.capabilities.unregister(typeKey)
      this.options.nodeUpgrades?.unregister(typeKey)
      for (const registry of this.options.executors ?? []) {
        registry.unregister(typeKey)
      }
    }
    this.registeredTypeKeys.clear()
    for (const typeKey of nextByType.keys()) this.registeredTypeKeys.add(typeKey)
    this.records = next
    this.byTypeKey = nextByType
    if (options.notify === true) {
      this.options.onChange?.({
        action: 'refreshed',
        id: '',
        typeKey: '',
      })
    }
    return [...this.records.values()].map(toComponentSummary)
  }

  async list(): Promise<ComponentSummary[]> {
    return this.refresh()
  }

  async get(id: string): Promise<ComponentDetail | undefined> {
    await this.refresh()
    const record = this.records.get(id)
    return record === undefined ? undefined : toComponentDetail(record)
  }

  getByTypeKey(typeKey: string): ComponentRecord | undefined {
    return this.byTypeKey.get(typeKey)
  }

  async create(input: ComponentWriteInput): Promise<ComponentDetail> {
    await this.refresh()
    if (this.records.has(input.id)) {
      throw new Error(`component "${input.id}" already exists`)
    }
    const metadata = normalizeComponentInput(input)
    const record = await this.store.save(toWriteInput(metadata, input.script))
    await this.refresh()
    this.options.onChange?.({
      action: 'created',
      id: record.id,
      typeKey: record.typeKey,
    })
    return toComponentDetail(record)
  }

  async update(
    id: string,
    patch: Partial<Omit<ComponentWriteInput, 'id'>>,
  ): Promise<ComponentDetail> {
    await this.refresh()
    const existing = this.records.get(id)
    if (existing === undefined) {
      throw new Error(`component "${id}" does not exist`)
    }
    const merged: ComponentWriteInput = {
      id,
      title: patch.title ?? existing.title,
      description: patch.description ?? existing.description,
      version: patch.version ?? existing.version,
      migrations: patch.migrations ?? existing.migrations,
      tags: patch.tags ?? existing.tags,
      input: patch.input ?? existing.input,
      output: patch.output ?? existing.output,
      ...(patch.whenToUse ?? existing.whenToUse) !== undefined
        ? { whenToUse: patch.whenToUse ?? existing.whenToUse }
        : {},
      ...(patch.whenNotToUse ?? existing.whenNotToUse) !== undefined
        ? { whenNotToUse: patch.whenNotToUse ?? existing.whenNotToUse }
        : {},
      examples: patch.examples ?? existing.examples,
      sideEffects: patch.sideEffects ?? existing.sideEffects,
      idempotent: patch.idempotent ?? existing.idempotent,
      retryable: patch.retryable ?? existing.retryable,
      timeoutMs: patch.timeoutMs ?? existing.timeoutMs,
      memoryMb: patch.memoryMb ?? existing.memoryMb,
      script: patch.script ?? existing.script,
    }
    const metadata = normalizeComponentInput(merged)
    const record = await this.store.save(toWriteInput(metadata, merged.script))
    await this.refresh()
    this.options.onChange?.({
      action: 'updated',
      id: record.id,
      typeKey: record.typeKey,
    })
    return toComponentDetail(record)
  }

  async remove(id: string): Promise<boolean> {
    await this.refresh()
    const existing = this.records.get(id)
    if (existing === undefined) return false
    const removed = await this.store.remove(id)
    await this.refresh()
    if (removed) {
      this.options.onChange?.({
        action: 'deleted',
        id,
        typeKey: existing.typeKey,
      })
    }
    return removed
  }

  private registerUpgrades(record: ComponentRecord): void {
    const upgrades = this.options.nodeUpgrades
    if (upgrades === undefined) return
    if (record.version <= 1) {
      upgrades.unregister(record.typeKey)
      return
    }
    upgrades.register({
      typeKey: record.typeKey,
      latestVersion: record.version,
      description: `Component ${record.id} schema migrations`,
      steps: record.migrations.map((migration) => ({
        from: migration.from,
        to: migration.to,
        ...(migration.description !== undefined
          ? { description: migration.description }
          : {}),
        migrate: (node): NodeMigrationOutcome => {
          for (const [from, to] of Object.entries(
            migration.renameInputs ?? {},
          )) {
            renameParamChild(node.input, from, to)
          }
          for (const name of migration.removeInputs ?? []) {
            removeParamChild(node.input, name)
          }
          const refRenames = []
          for (const [from, to] of Object.entries(
            migration.renameOutputs ?? {},
          )) {
            if (renameParamChild(node.output, from, to)) {
              refRenames.push({ from, to })
            }
          }
          return refRenames.length > 0 ? { refRenames } : {}
        },
      })),
    })
  }

  private resolverFor(
    records: Map<string, ComponentRecord>,
  ): ComponentScriptResolver {
    return (typeKey) => records.get(typeKey)
  }
}

function toWriteInput(
  metadata: ComponentMetadata,
  script: string,
): ComponentWriteInput {
  return {
    id: metadata.id,
    title: metadata.title,
    description: metadata.description,
    version: metadata.version,
    migrations: metadata.migrations,
    tags: metadata.tags,
    input: metadata.input,
    output: metadata.output,
    ...(metadata.whenToUse !== undefined
      ? { whenToUse: metadata.whenToUse }
      : {}),
    ...(metadata.whenNotToUse !== undefined
      ? { whenNotToUse: metadata.whenNotToUse }
      : {}),
    examples: metadata.examples,
    sideEffects: metadata.sideEffects,
    idempotent: metadata.idempotent,
    retryable: metadata.retryable,
    timeoutMs: metadata.timeoutMs,
    memoryMb: metadata.memoryMb,
    script,
  }
}
