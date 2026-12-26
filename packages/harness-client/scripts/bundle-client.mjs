#!/usr/bin/env node
/** Bundle the DataMarten Harness client browser entry into the module-loader format. */
import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const result = await build({
  absWorkingDir: root,
  entryPoints: ['lib/types/client/index.js'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
})
const code = result.outputFiles[0]?.text ?? ''
if (code.length === 0) throw new Error('esbuild did not produce client bundle output')
const wrapped = `window.__ModuleLoader__.load({id:\`@datamarten/harness-client\`,factory:require=>{var module={exports:{}};var exports=module.exports;${code}\nreturn module.exports}});
`
await writeFile(resolve(root, 'lib/client.js'), wrapped, 'utf8')
console.log('DataMarten harness client bundle: lib/client.js')
