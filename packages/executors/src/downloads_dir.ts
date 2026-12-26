/** Resolve the user's real system Downloads directory. */

import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function systemDownloadsDir(): string {
  if (process.platform === 'win32') {
    const fromShell = queryWindowsDownloadsDir()
    if (fromShell !== undefined) return fromShell
  }
  if (process.platform === 'linux') {
    try {
      const output = execFileSync('xdg-user-dir', ['DOWNLOAD'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (output.length > 0 && output !== homedir()) return output
    } catch {
      // Fall back to the conventional home Downloads path.
    }
  }
  return join(homedir(), 'Downloads')
}

function queryWindowsDownloadsDir(): string | undefined {
  const script =
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " +
    '$shell = New-Object -ComObject Shell.Application; ' +
    "$folder = $shell.Namespace('shell:Downloads'); " +
    'if ($folder -ne $null) { $folder.Self.Path }'
  try {
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      },
    )
      .replace(/^﻿/, '')
      .trim()
    if (output.length > 0) return output
  } catch {
    // Fall back to the conventional home Downloads path.
  }
  return undefined
}
