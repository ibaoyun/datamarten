import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DATAMARTEN_ROOT_ENV,
  resolveDataMartenPaths,
} from '../src/index.ts'

const previousRoot = process.env[DATAMARTEN_ROOT_ENV]

afterEach(() => {
  if (previousRoot === undefined) delete process.env[DATAMARTEN_ROOT_ENV]
  else process.env[DATAMARTEN_ROOT_ENV] = previousRoot
})

describe('DataMarten unified storage paths', () => {
  it('defaults every persistent directory under ~/.datamarten', () => {
    delete process.env[DATAMARTEN_ROOT_ENV]
    const root = join(homedir(), '.datamarten')
    expect(resolveDataMartenPaths()).toEqual({
      rootDir: root,
      dataDir: join(root, 'tasks'),
      componentsDir: join(root, 'components'),
      pwProfilesDir: join(root, 'pwprofiles'),
      featureLibraryPath: join(root, 'features', 'features.sqlite'),
    })
  })

  it('derives all directories from an explicit rootDir', () => {
    const root = resolve('/srv/datamarten')
    const paths = resolveDataMartenPaths({ rootDir: root })
    expect(paths.rootDir).toBe(root)
    expect(paths.dataDir).toBe(join(root, 'tasks'))
    expect(paths.componentsDir).toBe(join(root, 'components'))
    expect(paths.pwProfilesDir).toBe(join(root, 'pwprofiles'))
    expect(paths.featureLibraryPath).toBe(
      join(root, 'features', 'features.sqlite'),
    )
  })

  it('keeps sibling directories under the parent of a custom tasks dataDir', () => {
    const root = resolve('/srv/dm')
    const paths = resolveDataMartenPaths({ dataDir: join(root, 'tasks') })
    expect(paths.rootDir).toBe(root)
    expect(paths.dataDir).toBe(join(root, 'tasks'))
    expect(paths.componentsDir).toBe(join(root, 'components'))
    expect(paths.pwProfilesDir).toBe(join(root, 'pwprofiles'))
  })

  it('uses a non-tasks dataDir as the root for derived directories', () => {
    const root = resolve('/srv/custom-data')
    const paths = resolveDataMartenPaths({ dataDir: root })
    expect(paths.rootDir).toBe(root)
    expect(paths.dataDir).toBe(root)
    expect(paths.componentsDir).toBe(join(root, 'components'))
    expect(paths.pwProfilesDir).toBe(join(root, 'pwprofiles'))
  })

  it('reads DATAMARTEN_ROOT and allows explicit overrides', () => {
    const root = resolve('/env/datamarten')
    process.env[DATAMARTEN_ROOT_ENV] = root
    expect(resolveDataMartenPaths()).toMatchObject({
      rootDir: root,
      dataDir: join(root, 'tasks'),
    })
    const overridden = resolveDataMartenPaths({
      componentsDir: resolve('/elsewhere/components'),
      pwProfilesDir: resolve('/elsewhere/profiles'),
      featureLibraryPath: resolve('/elsewhere/features.sqlite'),
    })
    expect(overridden.rootDir).toBe(root)
    expect(overridden.componentsDir).toBe(resolve('/elsewhere/components'))
    expect(overridden.pwProfilesDir).toBe(resolve('/elsewhere/profiles'))
    expect(overridden.featureLibraryPath).toBe(
      resolve('/elsewhere/features.sqlite'),
    )
  })
})
