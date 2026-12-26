/**
 * Loop macro expansion.
 *
 * A plan step with `repeat` is unrolled into explicit steps before commands are
 * generated. The graph stays readable and undoable; no hidden runtime loop node
 * is introduced. Dynamic iteration belongs in a script node.
 */

import {
  PlanValidationError,
  type PlanStep,
  type WorkflowPlan,
} from './schema.ts'

export interface ExpandLoopsOptions {
  /** Maximum steps after expansion. Defaults to 50. */
  maxSteps?: number
}

/** Expand literal `repeat` steps and remap dependencies. */
export function expandPlanLoops(
  plan: WorkflowPlan,
  options: ExpandLoopsOptions = {},
): WorkflowPlan {
  const maxSteps = options.maxSteps ?? 50
  const generated = new Map<string, PlanStep[]>()
  const expanded: PlanStep[] = []

  for (const step of plan.steps) {
    if (step.repeat === undefined) {
      expanded.push({ ...step })
      continue
    }
    const items =
      step.repeat.items ??
      Array.from({ length: step.repeat.count ?? 0 }, (_, index) => index)
    if (items.length === 0) {
      throw new PlanValidationError([
        `step "${step.id}" repeat requires count or items`,
      ])
    }
    const {
      repeat,
      input: originalInput,
      dependsOn: originalDependencies,
      ...base
    } = step
    const copies: PlanStep[] = items.map((item, index) => {
      const id = `${step.id}-${index + 1}`
      return {
        ...base,
        id,
        ...(originalInput !== undefined
          ? {
              input: substitute(originalInput, item, index) as Record<
                string,
                unknown
              >,
            }
          : {}),
        dependsOn: [
          ...(originalDependencies ?? []),
          ...(repeat.sequential !== false && index > 0
            ? [`${step.id}-${index}`]
            : []),
        ],
      }
    })
    generated.set(step.id, copies)
    expanded.push(...copies)
  }

  if (expanded.length > maxSteps) {
    throw new PlanValidationError([
      `expanded plan has ${expanded.length} steps, at most ${maxSteps} are allowed`,
    ])
  }

  // Fan-in: a non-loop step depending on a loop id waits for every iteration.
  const resolved = expanded.map((step) => {
    if (step.dependsOn === undefined) return step
    return {
      ...step,
      dependsOn: [
        ...new Set(
          step.dependsOn.flatMap(
            (dependency) =>
              generated.get(dependency)?.map((copy) => copy.id) ?? [
                dependency,
              ],
          ),
        ),
      ],
    }
  })
  return { ...plan, steps: resolved }
}

function substitute(value: unknown, item: unknown, index: number): unknown {
  if (typeof value === 'string') {
    const whole = /^\{\{\s*(item|index)\s*\}\}$/u.exec(value)
    if (whole != null) {
      return whole[1] === 'index' ? index : item
    }
    return value
      .replace(/\{\{\s*index\s*\}\}/gu, String(index))
      .replace(/\{\{\s*item\s*\}\}/gu, () => String(item))
  }
  if (Array.isArray(value)) {
    return value.map((entry) => substitute(entry, item, index))
  }
  if (value != null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        substitute(entry, item, index),
      ]),
    )
  }
  return value
}
