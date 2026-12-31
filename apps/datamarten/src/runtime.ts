/**
 * Shared DataMarten runtime composition.
 *
 * Both the HTTP server entry and the CLI create the same kernel objects here so
 * standalone modes cannot drift apart.
 */

import { join } from 'node:path'
import {
  BuiltinCapabilityProvider,
  seedExampleWorkflow,
} from '@datamarten/builtin'
import { TaskTableProvider } from '@datamarten/dataset'
import { CapabilityRegistry } from '@datamarten/core'
import { FeatureLibraryService } from '@datamarten/feature-library'
import {
  BrowserSessionManager,
  createBuiltinExecutorRegistry,
  type NodeExecutorRegistry,
} from '@datamarten/executors'
import { WorkflowService, type TaskView } from '@datamarten/service'
import {
  FilePartitionStore,
  FilePartitionedRunRecordStore,
  FilePartitionedTaskRunStateStore,
  FileTaskDocumentStore,
  resolveDataMartenPaths,
  resolveTaskDirectory,
} from '@datamarten/storage'

export interface RuntimeOptions {
  /** Unified DataMarten root directory. */
  rootDir?: string
  /** Root directory for task documents and run records. */
  dataDir?: string
  /** Create the example task when the task store is empty. */
  seed?: boolean
}

export interface DataMartenRuntime {
  rootDir: string
  dataDir: string
  componentsDir: string
  pwProfilesDir: string
  featureLibraryPath: string
  capabilities: CapabilityRegistry
  executors: NodeExecutorRegistry
  browserSessionManager: BrowserSessionManager
  pageTitleBrowserSessionManager: BrowserSessionManager
  workflowService: WorkflowService
  featureLibrary: FeatureLibraryService
  seeded?: TaskView
}

/** Default standalone data directory. */
export function defaultDataDir(): string {
  return resolveDataMartenPaths().dataDir
}

/** Create the standalone kernel services for one data directory. */
export async function createRuntime(
  options: RuntimeOptions = {},
): Promise<DataMartenRuntime> {
  const paths = resolveDataMartenPaths({
    ...(options.rootDir !== undefined ? { rootDir: options.rootDir } : {}),
    ...(options.dataDir !== undefined ? { dataDir: options.dataDir } : {}),
  })
  const dataDir = paths.dataDir
  const capabilities = new CapabilityRegistry()
  capabilities.registerProvider(new BuiltinCapabilityProvider())
  await capabilities.refreshProviders()

  const store = new FileTaskDocumentStore(dataDir)
  const resolveTaskDir = (taskId: string): Promise<string> =>
    resolveTaskDirectory(dataDir, taskId)
  const browserSessionManager = new BrowserSessionManager()
  // Keep title lookups out of the task browser manager: acquiring with a
  // different headless mode there would replace the browser running a task.
  const pageTitleBrowserSessionManager = new BrowserSessionManager()
  const executors = createBuiltinExecutorRegistry({
    dataDir,
    resolveTaskDir,
    browserSessionManager,
  })
  const runs = new FilePartitionedRunRecordStore(dataDir)
  const workflowService = new WorkflowService({
    store,
    capabilities,
    executors: (node) => executors.resolve(node),
    runs,
    taskRunStates: new FilePartitionedTaskRunStateStore(dataDir),
    partitions: new FilePartitionStore(join(dataDir, 'partitions.json')),
    tables: new TaskTableProvider(dataDir, { resolveTaskDir }),
    pwProfilesDir: paths.pwProfilesDir,
    dataDir,
  })

  const seeded =
    options.seed === true ? await seedExampleWorkflow(workflowService) : undefined
  const featureLibrary = new FeatureLibraryService({
    dbPath: paths.featureLibraryPath,
  })

  return {
    rootDir: paths.rootDir,
    dataDir,
    componentsDir: paths.componentsDir,
    pwProfilesDir: paths.pwProfilesDir,
    featureLibraryPath: paths.featureLibraryPath,
    capabilities,
    executors,
    browserSessionManager,
    pageTitleBrowserSessionManager,
    workflowService,
    featureLibrary,
    ...(seeded != null ? { seeded } : {}),
  }
}
