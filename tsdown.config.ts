import { existsSync, globSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'

const workspace = ['packages/*', 'apps/*']
  .flatMap((pattern) => globSync(pattern, { cwd: import.meta.dirname }))
  .map((dir) => dir.replaceAll('\\', '/'))
  .filter(
    (dir) =>
      existsSync(join(import.meta.dirname, dir, 'package.json')) &&
      existsSync(join(import.meta.dirname, dir, 'tsconfig.json')),
  )
  .sort()

export default defineConfig({
  workspace,
  entry: ['lib/types/{index,startup}.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
