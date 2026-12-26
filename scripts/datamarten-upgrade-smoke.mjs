#!/usr/bin/env node
/** Check a Harness profile after a Harness/DataMarten upgrade. */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const profile = value('profile', 'web')
const dshHome = resolve(value('dsh-home', process.env.DSH_HOME ?? join(homedir(), '.dsh')))
const profileDir = join(dshHome, 'profiles', profile)
const modules = join(profileDir, 'node_modules', '@datamarten')

const checks = []
const check = async (name, file) => {
  checks.push({ name, file, ok: existsSync(file) })
}

const adapterManifest = join(modules, 'adapter-harness', 'package.json')
let adapterVersion
if (existsSync(adapterManifest)) {
  adapterVersion = JSON.parse(await readFile(adapterManifest, 'utf8')).version
}

await check('adapter manifest', adapterManifest)
await check('adapter bundle', join(modules, 'adapter-harness', 'lib', 'index.js'))
await check('skills manifest', join(modules, 'skills', 'package.json'))
await check(
  'workflow-authoring skill',
  join(modules, 'skills', 'skills', 'workflow-authoring', 'SKILL.md'),
)
await check('client manifest', join(modules, 'harness-client', 'package.json'))
await check('client bundle', join(modules, 'harness-client', 'lib', 'client.js'))
await check('editor build', join(profileDir, 'datamarten', 'web', 'index.html'))

const patchPath = join(profileDir, 'cordis.patch.yml')
let patch = ''
if (existsSync(patchPath)) patch = await readFile(patchPath, 'utf8')
for (const id of [
  'datamarten-skills',
  'datamarten-adapter',
  'datamarten-harness-client',
]) {
  checks.push({
    name: `patch row ${id}`,
    file: patchPath,
    ok: patch.includes(`id: ${id}`),
  })
}

const failed = checks.filter((item) => !item.ok)
console.log(
  JSON.stringify(
    {
      ok: failed.length === 0,
      profile,
      profileDir,
      adapterVersion,
      checks,
    },
    null,
    2,
  ),
)
if (failed.length > 0) process.exitCode = 1
