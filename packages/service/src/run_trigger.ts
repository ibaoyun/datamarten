/** Entry points that start a workflow execution. */
export type RunTrigger = 'task-card' | 'cli' | 'editor-workflow' | 'mcp'

const RUN_TRIGGERS: readonly RunTrigger[] = [
  'task-card',
  'cli',
  'editor-workflow',
  'mcp',
]

export function normalizeRunTrigger(value: unknown): RunTrigger | undefined {
  return typeof value === 'string' &&
    (RUN_TRIGGERS as readonly string[]).includes(value)
    ? (value as RunTrigger)
    : undefined
}

/**
 * Reset policy for one run entry point.
 *
 * Keeping the scope rules in a small object makes new entry points (webhook,
 * schedule, external API) declarative instead of adding branches to
 * WorkflowService.
 */
export class RunTriggerPolicy {
  constructor(readonly trigger: RunTrigger) {}

  /** Task card/CLI starts a brand-new task execution tree. */
  get resetsAllTaskContexts(): boolean {
    return (
      this.trigger === 'task-card' ||
      this.trigger === 'cli' ||
      this.trigger === 'mcp'
    )
  }

  /** Editor runs replace only the current workflow's context. */
  get resetsCurrentWorkflowContext(): boolean {
    return !this.resetsAllTaskContexts
  }

  /** Task card always launches the task's main (first) workflow. */
  get startsFromMainWorkflow(): boolean {
    return this.trigger === 'task-card' || this.trigger === 'mcp'
  }
}
