import { CapabilityDefinition, type NodeType } from '@datamarten/core'
import { applyNodeSubcategories } from '../node_groups.ts'
import { builtinConstraintsFor } from './constraints.ts'
import { dataNodes } from './data.ts'
import { networkNodes } from './network.ts'
import { flowNodes } from './flow.ts'
import { scriptNodes } from './script.ts'
import { officeNodes } from './office.ts'
import { aiNodes } from './ai.ts'
import { mediaNodes } from './media.ts'
import { systemNodes } from './system.ts'
import { browserNodes } from './browser.ts'
import { ioNodes } from './io.ts'
import { encodingNodes } from './encoding.ts'
import { securityNodes } from './security.ts'
import { mcpNodes } from './mcp.ts'

/** Anything that can register a capability definition. */
export interface NodeTypeRegistrar {
  register(type: NodeType | CapabilityDefinition): void
}

const DECLARED_BUILTIN_NODE_TYPES: NodeType[] = [
  ...dataNodes(),
  ...networkNodes(),
  ...flowNodes(),
  ...scriptNodes(),
  ...officeNodes(),
  ...aiNodes(),
  ...mediaNodes(),
  ...systemNodes(),
  ...browserNodes(),
  ...ioNodes(),
  ...encodingNodes(),
  ...securityNodes(),
  ...mcpNodes(),
]

/** Built-in capabilities with stable category/subcategory grouping. */
export const BUILTIN_NODE_TYPES: NodeType[] = applyNodeSubcategories(
  DECLARED_BUILTIN_NODE_TYPES,
)

/** Built-in definitions with structured documentation and node-local constraints. */
export const BUILTIN_CAPABILITY_DEFINITIONS: readonly CapabilityDefinition[] =
  BUILTIN_NODE_TYPES.map((type) =>
    CapabilityDefinition.fromNodeType(type, {
      constraints: builtinConstraintsFor(type),
    }),
  )

/** Register every built-in capability. */
export function registerBuiltinNodes(registrar: NodeTypeRegistrar): void {
  for (const definition of BUILTIN_CAPABILITY_DEFINITIONS) {
    registrar.register(definition)
  }
}
