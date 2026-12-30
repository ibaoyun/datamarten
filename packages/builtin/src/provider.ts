import {
  CapabilityDefinition,
  type CapabilityProvider,
} from '@datamarten/core'
import { BUILTIN_NODE_TYPES } from './capabilities/index.ts'

/** Built-in capability source backed by the static node declarations. */
export class BuiltinCapabilityProvider implements CapabilityProvider {
  readonly id = 'builtin'

  load(): readonly CapabilityDefinition[] {
    return BUILTIN_NODE_TYPES.map((type) =>
      CapabilityDefinition.fromNodeType(type),
    )
  }
}
