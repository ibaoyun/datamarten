import { BuiltinCapabilityProvider } from '@datamarten/builtin'
import {
  CapabilityAuditor,
  CapabilitySnapshot,
} from '@datamarten/catalog'
import { CapabilityRegistry } from '@datamarten/core'

const registry = new CapabilityRegistry()
registry.registerProvider(new BuiltinCapabilityProvider())
await registry.refreshProviders()
const snapshot = new CapabilitySnapshot(
  registry.listDefinitions(),
  registry.revision,
)
const report = new CapabilityAuditor().audit(snapshot)

console.log(
  `Capability audit: ${report.capabilityCount} capabilities, ` +
    `${report.counts.errors} errors, ${report.counts.warnings} warnings ` +
    `(snapshot ${report.snapshotRevision})`,
)
for (const item of report.issues) {
  console.log(
    `[${item.severity}] ${item.typeKey} ${item.rule}` +
      `${item.path !== undefined ? ` @ ${item.path}` : ''}: ${item.message}`,
  )
}
console.log('By rule:', JSON.stringify(report.counts.byRule))
if (report.counts.errors > 0) process.exitCode = 1
