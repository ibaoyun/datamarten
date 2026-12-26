#!/usr/bin/env node
/**
 * Assemble the single self-contained Harness Desktop bundle package and pack
 * it into an installable .tgz.
 *
 * Prerequisites (run before this script):
 *   pnpm run build
 *   pnpm run flutter:build
 */

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const DIST_ROOT = resolve(value('dist', join(ROOT, 'dist')))
const outDir = resolve(
  value('out', join(DIST_ROOT, 'datamarten-harness-desktop')),
)
const webRoot = resolve(
  value('web-root', join(ROOT, 'flutter', 'build', 'web')),
)
const templateDir = join(ROOT, 'packages/harness-desktop')
const adapterDir = join(ROOT, 'packages/adapter-harness')
const skillsDir = join(ROOT, 'packages/skills')
const clientDir = join(ROOT, 'packages/harness-client')

function requireFile(path, label) {
  if (!existsSync(path)) {
    throw new Error(`${label} not found: ${path}`)
  }
}

requireFile(join(templateDir, 'package.json'), 'bundle template manifest')
requireFile(join(templateDir, 'cordis.patch.yml'), 'bundle patch')
requireFile(join(templateDir, 'README.md'), 'bundle README')
requireFile(join(adapterDir, 'lib/index.js'), 'adapter-harness bundle')
requireFile(join(skillsDir, 'lib/index.js'), 'skills bundle')
requireFile(join(clientDir, 'lib/client.js'), 'harness-client bundle')
requireFile(join(webRoot, 'index.html'), 'Flutter Web build')

const manifest = JSON.parse(
  await readFile(join(templateDir, 'package.json'), 'utf8'),
)
const packageName = manifest.name
const version = manifest.version

await rm(outDir, { recursive: true, force: true })
await mkdir(join(outDir, 'lib'), { recursive: true })
await mkdir(DIST_ROOT, { recursive: true })

// Static bundle files.
await cp(join(templateDir, 'package.json'), join(outDir, 'package.json'))
await cp(join(templateDir, 'cordis.patch.yml'), join(outDir, 'cordis.patch.yml'))
await cp(join(templateDir, 'README.md'), join(outDir, 'README.md'))

// Host adapter (already bundles all core/service/executor packages).
await cp(join(adapterDir, 'lib/index.js'), join(outDir, 'lib/index.js'))

// Skills plugin plus its Markdown assets.
await cp(join(skillsDir, 'lib/index.js'), join(outDir, 'lib/skills.js'))
await cp(join(skillsDir, 'skills'), join(outDir, 'skills'), { recursive: true })
await cp(join(skillsDir, 'prompts'), join(outDir, 'prompts'), { recursive: true })

// Client plugin: the module-loader id must match the bundle package name.
const clientSource = await readFile(
  join(clientDir, 'lib/client.js'),
  'utf8',
)
const clientIdNeedle = '@datamarten/harness-client'
if (!clientSource.includes(clientIdNeedle)) {
  throw new Error(
    `harness-client bundle does not contain expected id "${clientIdNeedle}"`,
  )
}
const clientBundle = clientSource
  .replaceAll(clientIdNeedle, packageName)
  .replace(/\n?\/\/# sourceMappingURL=client\.js\.map\s*$/u, '')
await writeFile(join(outDir, 'lib/client.js'), clientBundle, 'utf8')

// Embedded Flutter Web editor.
await cp(webRoot, join(outDir, 'web'), { recursive: true })

// Optional third-party notices.
const noticesDir = join(ROOT, 'dist', 'datamarten-notices')
const noticesIncluded = existsSync(noticesDir)
if (noticesIncluded) {
  await cp(noticesDir, join(outDir, 'notices'), { recursive: true })
}

// Produce the installable npm-compatible tarball.
const beforeTarballs = new Set(
  existsSync(DIST_ROOT) ? await listTarballs(DIST_ROOT) : [],
)
const packOutput = execFileSync(
  process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
  ['pack', '--pack-destination', DIST_ROOT],
  { cwd: outDir, encoding: 'utf8', shell: process.platform === 'win32' },
).trim()
const afterTarballs = await listTarballs(DIST_ROOT)
const created =
  afterTarballs.find((name) => !beforeTarballs.has(name)) ??
  afterTarballs.find((name) => name.includes(version))
if (created === undefined) {
  throw new Error(
    `pnpm pack did not produce a tarball in ${DIST_ROOT}: ${packOutput}`,
  )
}
const canonicalName = `datamarten-harness-desktop-${version}.tgz`
const canonicalPath = join(DIST_ROOT, canonicalName)
const createdPath = join(DIST_ROOT, created)
if (createdPath !== canonicalPath) {
  await rm(canonicalPath, { force: true })
  await cp(createdPath, canonicalPath)
  await rm(createdPath, { force: true })
}

console.log(`DataMarten bundle directory: ${outDir}`)
console.log(`DataMarten bundle tarball:   ${canonicalPath}`)
console.log(
  `Install in Harness Desktop: 请安装本地插件：${canonicalPath}`,
)

async function listTarballs(dir) {
  const { readdir } = await import('node:fs/promises')
  return (await readdir(dir)).filter((name) => name.endsWith('.tgz'))
}
