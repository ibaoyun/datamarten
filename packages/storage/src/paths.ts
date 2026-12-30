import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Environment override for the unified DataMarten root directory. */
export const DATAMARTEN_ROOT_ENV = 'DATAMARTEN_ROOT'

/** Canonical directories under one migration-friendly DataMarten root. */
export interface DataMartenPaths {
  /** Root directory containing tasks, components and browser profiles. */
  rootDir: string
  /** Task documents, tables, runs, WebAPI/MCP configs and authoring state. */
  dataDir: string
  /** Custom component `.mjs` directory. */
  componentsDir: string
  /** Persistent Playwright browser profiles. */
  pwProfilesDir: string
  /** Single-file SQLite AI feature library. */
  featureLibraryPath: string
}

export interface DataMartenPathOptions {
  rootDir?: string
  dataDir?: string
  componentsDir?: string
  pwProfilesDir?: string
  featureLibraryPath?: string
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Resolve the unified DataMarten storage layout.
 *
 * Defaults to `~/.datamarten` with `tasks/`, `components/` and `pwprofiles/`.
 * A custom `dataDir` keeps sibling directories under the same derived root
 * (a path ending in `tasks` uses its parent; any other path uses itself).
 */
export function resolveDataMartenPaths(
  options: DataMartenPathOptions = {},
): DataMartenPaths {
  const explicitRoot = nonEmpty(options.rootDir)
  const explicitData = nonEmpty(options.dataDir)
  const envRoot = nonEmpty(process.env[DATAMARTEN_ROOT_ENV])
  let rootDir: string
  if (explicitRoot !== undefined) {
    rootDir = resolve(explicitRoot)
  } else if (explicitData !== undefined) {
    const resolvedData = resolve(explicitData)
    rootDir =
      basename(resolvedData) === 'tasks'
        ? dirname(resolvedData)
        : resolvedData
  } else if (envRoot !== undefined) {
    rootDir = resolve(envRoot)
  } else {
    rootDir = join(homedir(), '.datamarten')
  }
  const dataDir =
    explicitData !== undefined ? resolve(explicitData) : join(rootDir, 'tasks')
  const componentsDir =
    nonEmpty(options.componentsDir) !== undefined
      ? resolve(nonEmpty(options.componentsDir)!)
      : join(rootDir, 'components')
  const pwProfilesDir =
    nonEmpty(options.pwProfilesDir) !== undefined
      ? resolve(nonEmpty(options.pwProfilesDir)!)
      : join(rootDir, 'pwprofiles')
  const featureLibraryPath =
    nonEmpty(options.featureLibraryPath) !== undefined
      ? resolve(nonEmpty(options.featureLibraryPath)!)
      : join(rootDir, 'features', 'features.sqlite')
  return {
    rootDir,
    dataDir,
    componentsDir,
    pwProfilesDir,
    featureLibraryPath,
  }
}

/** Default task/data directory under the unified DataMarten root. */
export function defaultDataMartenDataDir(): string {
  return resolveDataMartenPaths().dataDir
}
