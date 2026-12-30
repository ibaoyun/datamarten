import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  deps: {
    neverBundle: [
      'playwright',
      'playwright-core',
      /^playwright(?:-core)?\//,
    ],
    alwaysBundle: [
      '@datamarten/adapter-standalone',
      '@datamarten/builtin',
      '@datamarten/catalog',
      '@datamarten/contracts',
      '@datamarten/core',
      '@datamarten/dataset',
      '@datamarten/executors',
      '@datamarten/feature-library',
      '@datamarten/planner',
      '@datamarten/service',
      '@datamarten/storage',
      'exceljs',
      '@modelcontextprotocol/client',
      /^@modelcontextprotocol\//,
    ],
  },
})
