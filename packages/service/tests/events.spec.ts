import { describe, expect, it } from 'vitest'
import { DomainEventBus, type DomainEvent } from '../src/index.ts'

describe('DomainEventBus', () => {
  it('publishes typed events and replays after a sequence', () => {
    const bus = new DomainEventBus()
    const first = bus.publish({
      type: 'task.created',
      taskId: 'task-1',
      payload: { name: 'demo' },
    })
    const second = bus.publish({
      type: 'table.changed',
      taskId: 'task-1',
      tableId: 'tbl-1',
      payload: { operation: 'write' },
    })
    expect(first.seq).toBe(1)
    expect(second.seq).toBe(2)
    expect(second.version).toBe(1)

    const replay: DomainEvent[] = []
    const unsubscribe = bus.subscribe(first.seq, (event) => replay.push(event))
    expect(replay).toEqual([second])
    unsubscribe()
  })

  it('supports new event types without transport changes', () => {
    const bus = new DomainEventBus()
    const event = bus.publish({
      type: 'variables.changed.v1',
      taskId: 'task-1',
      payload: { count: 2 },
    })
    expect(event.type).toBe('variables.changed.v1')
    expect(event.seq).toBe(1)
  })
})
