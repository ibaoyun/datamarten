import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { apply, inject } from '../src/client/index.ts'
import { DataMartenPanel } from '../src/client/components.tsx'
import { apply as hostApply } from '../src/index.ts'

describe('DataMarten Harness client plugin', () => {
  it('keeps the host face inert', () => {
    expect(() => hostApply()).not.toThrow()
  })

  it('renders the main panel iframe', () => {
    const html = renderToStaticMarkup(<DataMartenPanel />)
    expect(html).toContain('<iframe')
    expect(html).toContain('title="DataMarten"')
  })

  it('registers the sidebar entry and the main panel', () => {
    const registrations: Array<Record<string, unknown>> = []
    const ctx = {
      slots: {
        inject(_name: string, callback: () => void): void {
          callback()
        },
        register(options: Record<string, unknown>): () => void {
          registrations.push(options)
          return () => {}
        },
      },
    }
    apply(ctx as never)
    expect(inject).toEqual(['slots'])
    expect(registrations).toHaveLength(2)
    expect(registrations[0]).toMatchObject({ name: 'main', key: 'datamarten' })
    expect(registrations[1]).toMatchObject({
      name: 'sidebar.panellist',
      id: 'datamarten',
      order: 10,
    })
  })
})
