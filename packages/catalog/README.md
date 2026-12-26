# @datamarten/catalog

Read-only capability catalog over `NodeType` definitions.

## API (WP1.4)

```ts
import { CapabilityCatalog, type CapabilitySource } from '@datamarten/catalog'

const catalog = new CapabilityCatalog(registry)
catalog.list()                              // summaries, deprecated excluded
catalog.get('browser.open')                 // full detail or undefined
catalog.require('browser.open')             // full detail or throw
catalog.search({ text: 'browser', tags: ['extract'], category: 'browser' })
catalog.describe('browser.open')            // prompt-friendly text
```

- **Summary**: typeKey, title, description, version, tags, side effects,
  category, deprecated.
- **Detail**: summary + input/output/properties specs, input/output slots,
  whenToUse/whenNotToUse, examples, idempotent/retryable, permissions.
- **Search**: free text matches key/title/description/tags/guidance/examples,
  input/output field names, and side effects. ASCII queries require every term
  to match; CJK queries use character bigrams and rank by concept coverage so a
  natural-language sentence can select a capability. All requested tags and the
  category must match; deprecated entries are excluded unless
  `includeDeprecated: true`.
- **Describe**: renders identity, guidance, parameter fields (`name:type!` for
  required) and examples for planner prompts.

`CapabilitySource` is any object with `list()` and `get(typeKey)`; a
`NodeTypeRegistry` satisfies it.
