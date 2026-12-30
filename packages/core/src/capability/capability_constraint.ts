/**
 * Semantic capability constraints shared by prompt presenters and planners.
 *
 * Constraints describe node-local requirements without embedding prompt prose
 * or validation code in the capability definition itself.
 */

export interface CapabilityConstraint {
  readonly id: string
  readonly kind: string
  readonly description: string
}

/** Require a specific capability to appear before this one in a workflow. */
export class RequiresPrecedingCapability implements CapabilityConstraint {
  readonly kind = 'requires_preceding_capability' as const

  constructor(
    readonly id: string,
    readonly requiredTypeKey: string,
    readonly description: string,
    readonly scope: 'same_workflow' = 'same_workflow',
  ) {}
}

/** Forbid a capability in the same workflow when this capability is used. */
export class ForbiddenCapability implements CapabilityConstraint {
  readonly kind = 'forbidden_capability' as const

  constructor(
    readonly id: string,
    readonly forbiddenTypeKey: string,
    readonly description: string,
  ) {}
}

/** Constrain the shape of one input field (for example selector arrays). */
export class ParameterShapeConstraint implements CapabilityConstraint {
  readonly kind = 'parameter_shape' as const

  constructor(
    readonly id: string,
    readonly parameterPath: string,
    readonly expectedShape: 'array' | 'string' | 'object' | 'reference',
    readonly description: string,
  ) {}
}
