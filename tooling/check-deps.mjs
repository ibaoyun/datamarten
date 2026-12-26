#!/usr/bin/env node
/**
 * Enforce the DataMarten dependency boundary:
 * only adapter packages may depend on or import `@deepseek-ai/*`.
 *
 * Run from anywhere: node tooling/check-deps.mjs
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const allowed = new Set([
  '@datamarten/adapter-harness',
  '@datamarten/harness-client',
  '@datamarten/harness-host',
  '@datamarten/skills',
])
const dependencySections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]
const sourceExtensions = new Set(['.ts', '.tsx', '.mts', '.cts'])
const harnessImport = /(?:from\s*['"]|import\s*\(\s*['"]|require\s*\(\s*['"])@deepseek-ai\//

const errors = []
const checked = []

const listDirs = parent => {
  const dir = join(root, parent)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join(parent, entry.name))
}

const walk = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'lib') continue
      walk(path)
    } else if (sourceExtensions.has(path.slice(path.lastIndexOf('.')))) {
      const text = readFileSync(path, 'utf8')
      if (harnessImport.test(text)) {
        errors.push(`${relative(root, path)}: imports @deepseek-ai/*; only adapters may do so`)
      }
    }
  }
}

const candidates = [
  ...listDirs('packages'),
  ...listDirs('apps'),
]

for (const dir of candidates) {
  const manifestPath = join(root, dir, 'package.json')
  if (!existsSync(manifestPath)) continue
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!manifest.name?.startsWith('@datamarten/')) continue
  checked.push(manifest.name)

  if (allowed.has(manifest.name)) continue

  for (const section of dependencySections) {
    for (const dependency of Object.keys(manifest[section] ?? {})) {
      if (dependency.startsWith('@deepseek-ai/')) {
        errors.push(`${manifest.name}: ${section}.${dependency} is a Harness dependency; only adapters may depend on it`)
      }
    }
  }

  const src = join(root, dir, 'src')
  if (existsSync(src)) walk(src)
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}

console.log(
  `Dependency boundary OK: ${checked.length} packages checked; ` +
    `Harness imports confined to ${[...allowed].join(', ')}.`,
)
