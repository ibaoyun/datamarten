#!/usr/bin/env node
/**
 * Assemble the DataMarten Harness Desktop plugin pack.
 *
 * The pack contains the Host adapter, skills, client plugin, Flutter Web editor,
 * and an installer that copies them into a Harness Desktop profile. Native
 * Electron signing/installers remain the Harness release pipeline's job.
 */

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const outDir = resolve(value('out', join(ROOT, 'dist', 'datamarten-harness-desktop')))
const webRoot = resolve(
  value('web-root', join(ROOT, 'flutter', 'build', 'web')),
)

const sources = {
  adapter: join(ROOT, 'packages/adapter-harness'),
  skills: join(ROOT, 'packages/skills'),
  client: join(ROOT, 'packages/harness-client'),
}

for (const [name, source] of Object.entries(sources)) {
  if (!existsSync(join(source, 'lib', 'index.js'))) {
    throw new Error(`${name} is not built: ${join(source, 'lib', 'index.js')}`)
  }
}
if (!existsSync(join(webRoot, 'index.html'))) {
  throw new Error(`Flutter Web build not found: ${webRoot}`)
}

await rm(outDir, { recursive: true, force: true })
await mkdir(join(outDir, 'plugins', '@datamarten'), { recursive: true })

async function copyPackage(source, name, extras = []) {
  const target = join(outDir, 'plugins', '@datamarten', name)
  await mkdir(target, { recursive: true })
  await cp(join(source, 'package.json'), join(target, 'package.json'))
  await cp(join(source, 'lib'), join(target, 'lib'), { recursive: true })
  for (const extra of extras) {
    if (existsSync(join(source, extra))) {
      await cp(join(source, extra), join(target, extra), { recursive: true })
    }
  }
}

await copyPackage(sources.adapter, 'adapter-harness')
await copyPackage(sources.skills, 'skills', ['skills', 'prompts'])
await copyPackage(sources.client, 'harness-client')

// adapter-harness keeps Playwright external; ship it beside the plugin so the
// profile stays self-contained outside the workspace.
const playwrightOut = join(outDir, 'plugins', '@datamarten', 'adapter-harness', 'node_modules')
for (const pkg of ['playwright', 'playwright-core']) {
  const version = pkg === 'playwright' ? '1.61.1' : '1.61.1'
  const source = join(ROOT, 'node_modules', '.pnpm', `${pkg}@${version}`, 'node_modules', pkg)
  if (!existsSync(source)) throw new Error(`Playwright package not found: ${source}`)
  await cp(source, join(playwrightOut, pkg), { recursive: true })
}

await cp(webRoot, join(outDir, 'web'), { recursive: true })

const noticesDir = join(ROOT, 'dist', 'datamarten-notices')
const noticesIncluded = existsSync(noticesDir)
if (noticesIncluded) {
  await cp(noticesDir, join(outDir, 'notices'), { recursive: true })
}
await cp(
  join(ROOT, 'scripts/datamarten-desktop/install.mjs'),
  join(outDir, 'install.mjs'),
)
await cp(
  join(ROOT, 'scripts/datamarten-desktop/README.md'),
  join(outDir, 'README.md'),
)

const manifest = {
  name: 'datamarten-harness-desktop',
  version: JSON.parse(
    await readFile(join(ROOT, 'packages/adapter-harness/package.json'), 'utf8'),
  ).version,
  builtAt: new Date().toISOString(),
  webRoot,
  notices: noticesIncluded ? 'notices/THIRD_PARTY_NOTICES.md' : null,
}
await writeFile(
  join(outDir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
)
console.log(`DataMarten desktop pack: ${outDir}`)
console.log('Run: node install.mjs [--profile desktop] [--dsh-home PATH]')
