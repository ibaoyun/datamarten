import type { NodeType } from '@datamarten/core'

/** Build a structurally valid example input for nodes without explicit examples. */
export function exampleInputForFields(
  fields: NodeType['input']['fields'],
): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  for (const field of fields) {
    if (field.required !== true) continue
    if (field.defaultValue !== undefined) {
      input[field.name] = field.defaultValue
      continue
    }
    switch (field.valueType) {
      case 'string':
      case 'datetime':
        input[field.name] =
          field.name === 'url' && typeof field.description === 'string'
            ? 'https://example.com'
            : field.name === 'script'
              ? '1 + 1'
              : '示例值'
        break
      case 'integer':
      case 'number':
        input[field.name] =
          field.name === 'width' ? 1280 : field.name === 'height' ? 720 : 1
        break
      case 'boolean':
        input[field.name] = true
        break
      case 'array':
        input[field.name] =
          field.name === 'selector' ? ['#example'] : []
        break
      case 'object':
        input[field.name] = {}
        break
      default:
        input[field.name] = ''
    }
  }
  return input
}
