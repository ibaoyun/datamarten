/**
 * @datamarten/core
 *
 * Kernel identity and pure domain model. The workflow engine lands in later
 * Phase 1 work packages; this package must never import `@deepseek-ai/*`.
 */

export * from './domain/index.ts'
export * from './capability/index.ts'
export * from './persistence/index.ts'
export * from './read_model/index.ts'
export * from './editing/index.ts'
export * from './engine/index.ts'

/** Product version shared by the kernel and its adapters. */
export const DATAMARTEN_VERSION = '1.2.0'

/** Minimal kernel description exposed by the standalone API. */
export interface KernelInfo {
  name: 'datamarten'
  version: string
  /** Whether this process is hosted by Harness. */
  harness: boolean
}

/** Describe the running kernel. */
export function kernelInfo(): KernelInfo {
  return {
    name: 'datamarten',
    version: DATAMARTEN_VERSION,
    harness: false,
  }
}
