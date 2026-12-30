/**
 * DataMarten kernel performance gate.
 *
 * Measures cold initialization, a 100-node command batch, the canvas read
 * model, and repeated-read heap growth. Budgets are deliberately generous so
 * the gate catches regressions rather than machine noise.
 */

import { performance } from 'node:perf_hooks'
import { CapabilityRegistry, type TaskDocumentStore } from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { WorkflowService } from '@datamarten/service'

class MemoryStore implements TaskDocumentStore {
  private readonly documents = new Map<string, string>()

  async read(taskId: string): Promise<string | undefined> {
    return this.documents.get(taskId)
  }

  async write(taskId: string, content: string): Promise<void> {
    this.documents.set(taskId, content)
  }

  async delete(taskId: string): Promise<boolean> {
    return this.documents.delete(taskId)
  }

  async list(): Promise<string[]> {
    return [...this.documents.keys()].sort()
  }
}

const BUDGETS = {
  coldStartMs: 3000,
  apply100Ms: 5000,
  read100Ms: 1000,
  heapGrowthMb: 128,
}

const started = performance.now()
const capabilities = new CapabilityRegistry()
registerBuiltinNodes(capabilities)
const service = new WorkflowService({
  store: new MemoryStore(),
  capabilities,
})
const task = await service.createTask({ name: 'perf-gate' })
const workflowId = task.activeWorkflowId!
const coldStartMs = performance.now() - started

const nodes = Array.from({ length: 100 }, (_, index) => {
  const node = service.createNode('script.run')
  const script =
    node.input.children.find((child) => child.name === 'script') ??
    node.input.children[0]
  if (script !== undefined) script.value = `console.log(${index})`
  return node
})

const applyStarted = performance.now()
const issues = await service.validateWorkflow(
  task.id,
  workflowId,
  nodes.map((node) => ({ op: 'add_node', node })),
)
const applied = await service.applyWorkflow(
  task.id,
  workflowId,
  0,
  nodes.map((node) => ({ op: 'add_node', node })),
)
const apply100Ms = performance.now() - applyStarted

const readStarted = performance.now()
const workflow = await service.getWorkflow(task.id, workflowId)
const serialized = JSON.stringify(workflow)
const read100Ms = performance.now() - readStarted

const heapBefore = process.memoryUsage().heapUsed
for (let index = 0; index < 200; index += 1) {
  JSON.stringify(await service.getWorkflow(task.id, workflowId))
}
const heapGrowthMb =
  (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024)

const report = {
  ok: true,
  nodeTypes: capabilities.list().length,
  nodeCount: applied.workflow.nodes.length,
  readModelNodes: workflow.nodes.length,
  readModelBytes: serialized.length,
  validationIssues: issues.length,
  coldStartMs: Number(coldStartMs.toFixed(1)),
  apply100Ms: Number(apply100Ms.toFixed(1)),
  read100Ms: Number(read100Ms.toFixed(1)),
  heapGrowthMb: Number(heapGrowthMb.toFixed(1)),
  budgets: BUDGETS,
}

const failures: string[] = []
if (report.coldStartMs > BUDGETS.coldStartMs) failures.push('coldStartMs')
if (report.apply100Ms > BUDGETS.apply100Ms) failures.push('apply100Ms')
if (report.read100Ms > BUDGETS.read100Ms) failures.push('read100Ms')
if (report.heapGrowthMb > BUDGETS.heapGrowthMb) failures.push('heapGrowthMb')
if (report.nodeCount !== 100 || report.readModelNodes !== 100) {
  failures.push('nodeCount')
}
if (report.validationIssues !== 0) failures.push('validationIssues')

console.log(
  JSON.stringify({ ...report, ok: failures.length === 0, failures }, null, 2),
)
if (failures.length > 0) process.exitCode = 1
