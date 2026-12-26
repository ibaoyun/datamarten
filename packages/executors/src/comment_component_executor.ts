/** Comment no-op and extension component passthrough. */

import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export class CommentExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    return { comment: (context.input as { text?: unknown }).text ?? '' }
  }
}

export class ExtensionComponentExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      component?: unknown
      value?: unknown
    }
    return {
      component: typeof input.component === 'string' ? input.component : '',
      value: input.value ?? null,
    }
  }
}
