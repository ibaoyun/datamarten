/** Parent-frame bridge using Harness Desktop's existing preload capabilities. */

export const DATAMARTEN_BRIDGE_REQUEST = 'datamarten-desktop:request'
export const DATAMARTEN_BRIDGE_RESPONSE = 'datamarten-desktop:response'

export type HostBridgeResult =
  | { ok: true; result: unknown }
  | { ok: false; error: string }

interface HostPathsGlobal {
  pathFor?(file: File): string
}

interface DirectoryPickerGlobal {
  pick?(): Promise<string | null>
}

function hostPaths(): HostPathsGlobal | undefined {
  return (window as unknown as { __DSH_HOST_PATHS__?: HostPathsGlobal })
    .__DSH_HOST_PATHS__
}

function directoryPicker(): DirectoryPickerGlobal | undefined {
  return (
    window as unknown as { __DSH_DIRECTORY_PICKER__?: DirectoryPickerGlobal }
  ).__DSH_DIRECTORY_PICKER__
}

function pathFor(file: File): string {
  const bridge = hostPaths()
  if (typeof bridge?.pathFor !== 'function') return ''
  try {
    const value = bridge.pathFor(file)
    return typeof value === 'string' ? value.trim() : ''
  } catch {
    return ''
  }
}

function pickerExtensions(rawParams: unknown): string[] {
  if (rawParams === null || typeof rawParams !== 'object') return []
  const raw = (rawParams as Record<string, unknown>).extensions
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw.slice(0, 50)) {
    if (typeof item !== 'string') continue
    const cleaned = item
      .trim()
      .replace(/^\./, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase()
    if (cleaned.length > 0 && !result.includes(cleaned)) result.push(cleaned)
  }
  return result
}

function pickWithInput(multiple: boolean, extensions: readonly string[]): Promise<File[]> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || document.body === null) {
      resolve([])
      return
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = multiple
    if (extensions.length > 0) {
      input.accept = extensions.map((ext) => `.${ext}`).join(',')
    }
    input.style.position = 'fixed'
    input.style.left = '-9999px'
    input.style.top = '-9999px'
    let settled = false
    const finish = (files: File[]): void => {
      if (settled) return
      settled = true
      input.remove()
      resolve(files)
    }
    input.addEventListener('change', () => {
      finish(input.files == null ? [] : Array.from(input.files))
    })
    input.addEventListener('cancel', () => finish([]))
    document.body.appendChild(input)
    input.click()
  })
}

export async function handleDataMartenHostRequest(
  method: unknown,
  rawParams: unknown,
): Promise<HostBridgeResult> {
  try {
    switch (method) {
      case 'capabilities':
        return {
          ok: true,
          result: {
            filePicker: typeof hostPaths()?.pathFor === 'function',
            multiFilePicker: typeof hostPaths()?.pathFor === 'function',
            directoryPicker: typeof directoryPicker()?.pick === 'function',
            savePathPicker: typeof directoryPicker()?.pick === 'function',
            revealPath: false,
          },
        }
      case 'pickFile': {
        if (typeof hostPaths()?.pathFor !== 'function') {
          return { ok: false, error: 'host path bridge unavailable' }
        }
        const files = await pickWithInput(false, pickerExtensions(rawParams))
        const path = files.length > 0 ? pathFor(files[0]!) : ''
        return { ok: true, result: path === '' ? null : path }
      }
      case 'pickFiles': {
        if (typeof hostPaths()?.pathFor !== 'function') {
          return { ok: false, error: 'host path bridge unavailable' }
        }
        const files = await pickWithInput(true, pickerExtensions(rawParams))
        const paths = files.map(pathFor).filter((path) => path !== '')
        return { ok: true, result: paths }
      }
      case 'pickOutputFile': {
        const picker = directoryPicker()
        if (typeof picker?.pick !== 'function') {
          return { ok: false, error: 'host directory picker unavailable' }
        }
        const directory = await picker.pick()
        if (directory == null || directory.trim() === '') {
          return { ok: true, result: null }
        }
        const rawName =
          rawParams !== null && typeof rawParams === 'object'
            ? (rawParams as Record<string, unknown>).suggestedName
            : undefined
        const name =
          typeof rawName === 'string' && rawName.trim() !== ''
            ? rawName.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
            : 'output'
        const separator = directory.includes('\\') ? '\\' : '/'
        const trimmedDir = directory.replace(/[\\/]+$/u, '')
        return { ok: true, result: `${trimmedDir}${separator}${name}` }
      }
      case 'pickDirectory': {
        const picker = directoryPicker()
        if (typeof picker?.pick !== 'function') {
          return { ok: false, error: 'host directory picker unavailable' }
        }
        const path = await picker.pick()
        return { ok: true, result: path ?? null }
      }
      case 'revealPath':
        return { ok: true, result: false }
      default:
        return {
          ok: false,
          error: `unsupported bridge method: ${String(method)}`,
        }
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
