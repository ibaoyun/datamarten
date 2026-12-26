/**
 * Browser half: the DataMarten entry in the Harness sidebar and the main panel
 * it opens. The panel is a placeholder iframe until the Flutter Web build is
 * served by the DataMarten runtime.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: the root `main` keyed slot and the `sidebar.panellist` list.
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { DataMartenIcon, DataMartenPanel } from './components.tsx'

/** Services required by the browser half. */
export const inject = ['slots'] as const

const PANEL_ID = 'datamarten' as MainPanelId

/**
 * Register the DataMarten sidebar entry and the main panel it opens.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
  }, DataMartenPanel))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 10,
    label: () => 'DataMarten',
  }, DataMartenIcon))
}
