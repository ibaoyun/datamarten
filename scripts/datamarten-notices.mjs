#!/usr/bin/env node
/** Generate DataMarten plugin-pack third-party notices from the pnpm graph. */

import { execSync } from 'node:child_process'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(
  process.env.DATAMARTEN_NOTICES_DIR ??
    join(ROOT, 'dist', 'datamarten-notices'),
)

const packages = [
  '@datamarten/adapter-harness',
  '@datamarten/skills',
  '@datamarten/harness-client',
]

function listGraph(name) {
  const json = execSync(
    `pnpm --filter ${name} list --prod --depth Infinity --json`,
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  )
  return JSON.parse(json)
}

const KNOWN_LICENSES = {
  buffers: 'MIT',
}

function collect(node, entries, seen, fallbackName) {
  if (node == null || typeof node !== 'object') return
  const name =
    typeof node.name === 'string' ? node.name : fallbackName
  if (
    (typeof node.path !== 'string' &&
      !String(node.version).startsWith('link:')) ||
    (typeof node.path === 'string' && !existsSync(node.path))
  ) {
    // Optional platform packages that pnpm did not install are not bundled.
    return
  }
  const key = `${name}@${node.version}`
  if (!seen.has(key) && typeof name === 'string') {
    seen.add(key)
    entries.set(key, node)
  }
  for (const [childName, child] of Object.entries(node.dependencies ?? {})) {
    collect(child, entries, seen, childName)
  }
}

async function readLicense(node, name) {
  const path = typeof node.path === 'string' ? node.path : undefined
  if (path === undefined) {
    return { license: KNOWN_LICENSES[name] ?? 'UNKNOWN', text: undefined }
  }
  try {
    const manifest = JSON.parse(
      await readFile(join(path, 'package.json'), 'utf8'),
    )
    if (
      (Array.isArray(manifest.os) && !manifest.os.includes(process.platform)) ||
      (Array.isArray(manifest.cpu) && !manifest.cpu.includes(process.arch))
    ) {
      return { license: 'MIT', text: undefined, skip: true }
    }
    let license =
      typeof manifest.license === 'string'
        ? manifest.license
        : manifest.licenses
            ?.map((item) => item.type)
            .filter(Boolean)
            .join(' OR ') || KNOWN_LICENSES[name] || 'UNKNOWN'
    for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']) {
      const candidate = join(path, file)
      if (existsSync(candidate)) {
        return { license, text: await readFile(candidate, 'utf8') }
      }
    }
    return { license, text: undefined }
  } catch {
    return { license: 'UNKNOWN', text: undefined }
  }
}

const entries = new Map()
const seen = new Set()
for (const name of packages) {
  for (const node of listGraph(name)) collect(node, entries, seen)
}

await rm(outDir, { recursive: true, force: true })
await mkdir(join(outDir, 'licenses'), { recursive: true })

const rows = []
const missing = []
for (const key of [...entries.keys()].sort()) {
  const node = entries.get(key)
  const { license, text, skip } = await readLicense(
    node,
    key.slice(0, key.lastIndexOf('@')),
  )
  if (skip === true) continue
  rows.push({ key, license, text })
  if (license === 'UNKNOWN') missing.push(key)
  if (text !== undefined) {
    const safe = key.replace(/[^A-Za-z0-9_.-]+/gu, '_')
    await writeFile(join(outDir, 'licenses', `${safe}.txt`), text)
  }
}

const markdown = `# DataMarten Third-Party Notices

Generated from production dependency graphs of:
${packages.map((name) => `- \`${name}\``).join('\n')}

| Package | License | License text |
|---|---|---|
${rows
  .map(
    ({ key, license, text }) =>
      `| \`${key}\` | ${license} | ${text === undefined ? 'missing' : 'included'} |`,
  )
  .join('\n')}

License texts that could be located are in \`licenses/\`. DataMarten-owned
packages use MIT.
`
await writeFile(join(outDir, 'THIRD_PARTY_NOTICES.md'), markdown)

if (missing.length > 0) {
  console.error(
    `Missing license metadata for:\n${missing.map((item) => `- ${item}`).join('\n')}`,
  )
  process.exitCode = 1
}
console.log(`DataMarten notices: ${outDir}`)
console.log(`${rows.length} packages, ${missing.length} missing metadata`)
