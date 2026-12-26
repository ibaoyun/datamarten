/**
 * Variable scope composition for workflow run contexts.
 *
 * Precedence is explicit and shared by every entry point:
 * task defaults/inputs < caller variables < runtime-owned browser switches.
 * Nested workflows inherit a copy from their parent and may override values
 * through workflow.run variables without mutating the parent scope.
 */
export interface WorkflowStartVariablesInput {
  taskInputs: Record<string, unknown>
  overrides?: Record<string, unknown>
  runtime?: Record<string, unknown>
}

export interface NodeVariablesInput {
  taskInputs: Record<string, unknown>
  runtime?: Record<string, unknown>
}

export class RunVariableScope {
  static forWorkflowStart(
    input: WorkflowStartVariablesInput,
  ): Record<string, unknown> {
    return {
      ...input.taskInputs,
      ...(input.overrides ?? {}),
      ...(input.runtime ?? {}),
    }
  }

  static forStandaloneNode(
    input: NodeVariablesInput,
  ): Record<string, unknown> {
    return {
      ...input.taskInputs,
      ...(input.runtime ?? {}),
    }
  }

  static forNestedWorkflow(
    parentVariables: Readonly<Record<string, unknown>>,
    overrides?: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    return {
      ...parentVariables,
      ...(overrides ?? {}),
    }
  }

  static refreshRuntime(
    current: Readonly<Record<string, unknown>>,
    runtime: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    return {
      ...current,
      ...runtime,
    }
  }
}
