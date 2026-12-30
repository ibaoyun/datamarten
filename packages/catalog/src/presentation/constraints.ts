import type { CapabilityConstraint } from '@datamarten/core'

/** Render semantic capability constraints into planner-facing guidance. */
export class CapabilityConstraintPresenter {
  render(constraint: CapabilityConstraint): string {
    return constraint.description
  }
}
