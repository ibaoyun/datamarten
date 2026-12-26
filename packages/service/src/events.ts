/** Transport-neutral domain event emitted by the workflow service. */
export interface DomainEvent {
  seq: number
  type: string
  version: number
  taskId?: string
  workflowId?: string
  tableId?: string
  at: string
  payload: unknown
}

export type DomainEventInput = Omit<DomainEvent, 'seq' | 'at' | 'version'> & {
  version?: number
  at?: string
}

export type DomainEventListener = (event: DomainEvent) => void

/**
 * Small in-process event bus with replay support.
 *
 * Event types are open-ended: adding a new `domain.action` type does not
 * require changing the transport or the bus.
 */
export class DomainEventBus {
  private seq = 0
  private readonly history: DomainEvent[] = []
  private readonly listeners = new Set<DomainEventListener>()
  private readonly maxHistory: number

  constructor(options: { maxHistory?: number } = {}) {
    this.maxHistory = options.maxHistory ?? 1000
  }

  get lastSeq(): number {
    return this.seq
  }

  publish(input: DomainEventInput): DomainEvent {
    const event: DomainEvent = {
      seq: ++this.seq,
      type: input.type,
      version: input.version ?? 1,
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      ...(input.workflowId !== undefined
        ? { workflowId: input.workflowId }
        : {}),
      ...(input.tableId !== undefined ? { tableId: input.tableId } : {}),
      at: input.at ?? new Date().toISOString(),
      payload: input.payload ?? {},
    }
    this.history.push(event)
    if (this.history.length > this.maxHistory) {
      this.history.splice(0, this.history.length - this.maxHistory)
    }
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // A broken subscriber must not stop other subscribers.
      }
    }
    return event
  }

  /** Subscribe after `afterSeq`; replay missed events first. */
  subscribe(afterSeq: number, listener: DomainEventListener): () => void {
    for (const event of this.history) {
      if (event.seq <= afterSeq) continue
      try {
        listener(event)
      } catch {
        // Ignore replay listener errors.
      }
    }
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
