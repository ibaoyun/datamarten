import {
  ParameterShapeConstraint,
  RequiresPrecedingCapability,
  type CapabilityConstraint,
  type NodeType,
} from '@datamarten/core'

const SELECTOR_ARRAY_FIELDS = new Set(['selector', 'source', 'target'])

/** Node-local semantic constraints for a built-in capability. */
export function builtinConstraintsFor(
  type: NodeType,
): readonly CapabilityConstraint[] {
  const constraints: CapabilityConstraint[] = []
  if (!type.typeKey.startsWith('browser.playwright.')) return constraints

  for (const field of type.input.fields) {
    if (
      field.valueType !== 'array' ||
      !SELECTOR_ARRAY_FIELDS.has(field.name)
    ) {
      continue
    }
    constraints.push(
      new ParameterShapeConstraint(
        `${type.typeKey}.input.${field.name}.selector-array`,
        `input.${field.name}`,
        'array',
        `参数 ${field.name} 必须是 CSS/XPath 选择器数组，按优先级从主选择器到备用选择器排列；不要把多个选择器拼成一个字符串。每项可以是普通选择器或 $节点ID/字段引用。`,
      ),
    )
  }
  if (type.typeKey === 'browser.playwright.request') {
    constraints.push(
      new RequiresPrecedingCapability(
        'browser.playwright.request.requires-open',
        'browser.playwright.open',
        '必须先在同一流程中通过 browser.playwright.open 建立浏览器会话；禁止把 browser.playwright.request 作为第一个 Playwright 节点。',
      ),
    )
  }
  return constraints
}
