#!/usr/bin/env node
/** dataC legacy import / comparison CLI. */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { compareLegacyTask, importLegacyTask } from './index.ts'

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      'data-dir': { type: 'string' },
      overwrite: { type: 'boolean' },
      json: { type: 'boolean', short: 'j' },
    },
  })
  const command = positionals[0]
  const tskPath = positionals[1]
  if (tskPath === undefined || (command !== 'import' && command !== 'compare')) {
    console.error('usage: legacy-import <import|compare> <task.tsk> [--data-dir DIR] [--overwrite] [--json]')
    return 1
  }
  const dataDir =
    values['data-dir'] ?? join(homedir(), '.datamarten', 'tasks')

  if (command === 'import') {
    const report = await importLegacyTask({
      tskPath,
      dataDir,
      overwrite: values.overwrite === true,
    })
    if (values.json === true) console.log(JSON.stringify(report, null, 2))
    else {
      console.log(`Imported ${report.taskName} (${report.taskId})`)
      console.log(`Workflow names: ${report.workflowNames.join(', ') || '(none)'}`)
      for (const table of report.tables) {
        console.log(`  table ${table.name}: ${table.rows} rows, ${table.fields} fields`)
      }
      console.log(`Workflow graphs not converted: ${report.skippedWorkflows}`)
    }
    return 0
  }

  const report = await compareLegacyTask(tskPath, dataDir)
  if (values.json === true) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(`Comparison ${report.ok ? 'OK' : 'DIFF'} (${report.taskId})`)
    for (const table of report.tables) {
      console.log(
        `  ${table.name}: legacy ${table.legacyRows}, imported ${table.newRows}` +
          `${table.fieldsMatch ? '' : ', schema differs'}`,
      )
    }
    for (const issue of report.issues) console.log(`  - ${issue}`)
  }
  return report.ok ? 0 : 2
}

const isEntryPoint =
  process.argv[1] != null &&
  (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'))

if (isEntryPoint) {
  void main().then((code) => {
    process.exitCode = code
  })
}
