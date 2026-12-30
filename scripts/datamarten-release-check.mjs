#!/usr/bin/env node
/**
 * Local release gate for the DataMarten plugin pack.
 *
 * Checks version consistency and build artifacts, then writes a manifest with
 * hashes for the signing/release pipeline. It does not sign or publish.
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(ROOT, 'dist', 'datamarten-release')
const packages = [
  'adapter-harness',
  'skills',
  'harness-client',
  'core',
  'service',
  'planner',
  'catalog',
  'builtin',
  'contracts',
  'dataset',
  'executors',
  'storage',
  'adapter-standalone',
  'feature-library',
]

const failures = []
const versions = {}
for (const name of packages) {
  const manifestPath = join(ROOT, 'packages', name, 'package.json')
  if (!existsSync(manifestPath)) {
    failures.push(`missing package ${name}`)
    continue
  }
  versions[name] = JSON.parse(await readFile(manifestPath, 'utf8')).version
}
const uniqueVersions = [...new Set(Object.values(versions))]
if (uniqueVersions.length !== 1) {
  failures.push(`version mismatch: ${JSON.stringify(versions)}`)
}
const version = uniqueVersions[0] ?? 'unknown'

const required = [
  'packages/adapter-harness/lib/index.js',
  'packages/skills/lib/index.js',
  'packages/skills/skills/workflow-authoring/SKILL.md',
  'packages/harness-client/lib/client.js',
  'dist/datamarten-notices/THIRD_PARTY_NOTICES.md',
  'flutter/build/web/index.html',
]
const artifacts = []
for (const relative of required) {
  const file = resolve(ROOT, relative)
  if (!existsSync(file)) {
    failures.push(`missing artifact ${relative}`)
    continue
  }
  const content = await readFile(file)
  artifacts.push({
    path: relative,
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  })
}

const perfScript = join(ROOT, 'scripts/datamarten-perf-gate.ts')
if (!existsSync(perfScript)) failures.push('missing perf gate')

await mkdir(outDir, { recursive: true })
const manifest = {
  name: 'datamarten',
  version,
  harnessVersion: JSON.parse(
    await readFile(join(ROOT, 'package.json'), 'utf8'),
  ).version,
  generatedAt: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  ok: failures.length === 0,
  failures,
  artifacts,
}
await writeFile(
  join(outDir, 'release-manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
)
console.log(`DataMarten release manifest: ${join(outDir, 'release-manifest.json')}`)
console.log(`${version}: ${artifacts.length} artifacts, ${failures.length} failures`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
}
