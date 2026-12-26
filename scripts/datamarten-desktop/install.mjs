#!/usr/bin/env node
/** Install the DataMarten plugin pack into one Harness Desktop profile. */

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pack = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const profile = value('profile', 'desktop')
const dshHome = resolve(value('dsh-home', process.env.DSH_HOME ?? join(homedir(), '.dsh')))
const profileDir = join(dshHome, 'profiles', profile)
if (!existsSync(profileDir)) {
  throw new Error(`Harness profile not found: ${profileDir}`)
}

const modules = join(profileDir, 'node_modules', '@datamarten')
await mkdir(modules, { recursive: true })
for (const name of ['adapter-harness', 'skills', 'harness-client']) {
  const target = join(modules, name)
  await rm(target, { recursive: true, force: true })
  await cp(join(pack, 'plugins', '@datamarten', name), target, {
    recursive: true,
  })
}

const webTarget = join(profileDir, 'datamarten', 'web')
await rm(webTarget, { recursive: true, force: true })
await cp(join(pack, 'web'), webTarget, { recursive: true })

const patchPath = join(profileDir, 'cordis.patch.yml')
let patch = existsSync(patchPath)
  ? await readFile(patchPath, 'utf8')
  : '# DataMarten Harness profile patch\n'
if (patch.trim() === '[]') patch = ''
if (!patch.includes('id: datamarten-adapter')) {
  const webPath = webTarget.replaceAll('\\', '/')
  patch +=
    '\n- insert:\n' +
    '    - id: datamarten-skills\n' +
    '      name: "@datamarten/skills"\n' +
    '    - id: datamarten-adapter\n' +
    '      name: "@datamarten/adapter-harness"\n' +
    '      config:\n' +
    '        editor:\n' +
    `          webRoot: "${webPath}"\n` +
    '    - id: datamarten-harness-client\n' +
    '      name: "@datamarten/harness-client"\n'
  await writeFile(patchPath, patch, 'utf8')
  console.log(`Added DataMarten rows to ${patchPath}`)
} else if (!patch.includes('webRoot:')) {
  const webPath = webTarget.replaceAll('\\', '/')
  patch +=
    '\n- id: datamarten-adapter\n' +
    '  config:\n' +
    '    editor:\n' +
    `      webRoot: "${webPath}"\n`
  await writeFile(patchPath, patch, 'utf8')
  console.log(`Added editor.webRoot to ${patchPath}`)
} else {
  console.log(`DataMarten rows already present in ${patchPath}`)
}

console.log(`Installed DataMarten into profile "${profile}"`)
console.log('Restart Harness Desktop; DataMarten appears in the sidebar.')
