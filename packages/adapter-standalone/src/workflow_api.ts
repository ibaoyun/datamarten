import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { access, mkdir, readdir } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import ExcelJS from 'exceljs'
import {
  EditConflictError,
  EditError,
  type McpServer,
  type NodeResumeAction,
  type WebApiMethod,
  type WebApiProvider,
} from '@datamarten/core'
import {
  AuthoringConflictError,
  PlanRepairError,
  PlanValidationError,
  renderWorkflowDiff,
  type AuthoringService,
} from '@datamarten/planner'
import {
  McpService,
  WebApiService,
  WorkflowService,
  WorkflowServiceError,
  normalizeRunTrigger,
  type TaskTableFilter,
  type TaskTableFilterOperator,
} from '@datamarten/service'
import type {
  AuthoringChatBridge,
  AuthoringChatFileAccess,
} from './authoring_chat.ts'
import {
  HttpError,
  corsHeaders,
  readJson,
  sendJson,
} from './http.ts'

export interface ComponentAdminApi {
  readonly directory?: string
  list(): Promise<unknown>
  get(id: string): Promise<unknown>
  create(input: Record<string, unknown>): Promise<unknown>
  update(id: string, patch: Record<string, unknown>): Promise<unknown>
  remove(id: string): Promise<boolean>
  refresh(): Promise<unknown>
}

export interface PageTitleResult {
  title: string
  finalUrl?: string
  originalUrl?: string
}

export type PageTitleFetcher = (url: string) => Promise<PageTitleResult>

/**
 * Handle `/v1/tasks`, `/v1/catalog` and their subroutes.
 * @returns true when the request matched a workflow API route.
 */
export async function handleWorkflowApi(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: WorkflowService,
  authoring?: AuthoringService,
  authoringChat?: AuthoringChatBridge,
  webApiService?: WebApiService,
  mcpService?: McpService,
  components?: ComponentAdminApi,
  pageTitleFetcher?: PageTitleFetcher,
): Promise<boolean> {
  const parts = url.pathname.split('/').filter((part) => part.length > 0)
  if (parts[0] !== 'v1' || parts[1] === 'hello') return false

  try {
    await route(
      request,
      response,
      url,
      parts,
      service,
      authoring,
      authoringChat,
      webApiService,
      mcpService,
      components,
      pageTitleFetcher,
    )
  } catch (error) {
    sendError(response, error)
  }
  return true
}

function stripAnsi(value: string): string {
  return value.replace(/\u001B\[[0-9;]*m/gu, '')
}

function quickTaskBaseName(urlText: string): string {
  try {
    const url = new URL(urlText)
    const host = url.hostname
      .toLowerCase()
      .replace(/^www\./u, '')
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
    return host.length > 0 ? host : 'task'
  } catch {
    return 'task'
  }
}

function uniqueQuickTaskName(
  baseName: string,
  existingNames: ReadonlySet<string>,
): string {
  const base = baseName.slice(0, 60) || 'task'
  if (!existingNames.has(base)) return base
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = `${base}-${index}`
    if (!existingNames.has(candidate)) return candidate
  }
  return `${base}-${Date.now()}`
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  parts: string[],
  service: WorkflowService,
  authoring?: AuthoringService,
  authoringChat?: AuthoringChatBridge,
  webApiService?: WebApiService,
  mcpService?: McpService,
  components?: ComponentAdminApi,
  pageTitleFetcher?: PageTitleFetcher,
): Promise<void> {
  const method = request.method ?? 'GET'

  if (
    parts[1] === 'core' &&
    parts[2] === 'invoke' &&
    parts.length === 3
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asObjectOrEmpty(await readJson(request))
    const target = body['target']
    const methodName = body['method']
    const args = Array.isArray(body['args']) ? body['args'] : []
    if (typeof methodName !== 'string' || methodName.length === 0) {
      throw new HttpError(400, 'core invoke requires a method name')
    }
    const serviceMethods = new Set([
      'listTasks',
      'getTask',
      'getWorkflow',
      'validateWorkflow',
      'applyWorkflow',
      'startRun',
      'getRun',
      'listRuns',
      'getRunSessions',
      'listCapabilities',
      'listCapabilityGroups',
      'getCapability',
      'getTaskRunState',
      'getTaskOutput',
      'listPartitions',
      'pauseRun',
      'resumeRun',
      'cancelRun',
      'deleteRun',
    ])
    const authoringMethods = new Set([
      'plan',
      'apply',
      'undoLast',
      'getPlan',
    ])
    const allowed =
      target === 'authoring' ? authoringMethods : serviceMethods
    const instance =
      target === 'authoring' ? authoring : service
    if (instance == null) {
      throw new HttpError(503, 'requested core subsystem is not configured')
    }
    if (!allowed.has(methodName)) {
      throw new HttpError(400, `core method "${methodName}" is not allowed`)
    }
    const fn = (instance as unknown as Record<string, unknown>)[methodName]
    if (typeof fn !== 'function') {
      throw new HttpError(400, `core method "${methodName}" does not exist`)
    }
    const result = await (fn as (...values: unknown[]) => unknown).apply(
      instance,
      args,
    )
    sendJson(response, 200, { ok: true, result })
    return
  }

  if (parts[1] === 'components') {
    if (components == null) {
      throw new HttpError(503, 'components are not configured')
    }
    const runComponentAction = async <T>(action: () => Promise<T>): Promise<T> => {
      try {
        return await action()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new HttpError(400, message)
      }
    }
    if (parts.length === 2) {
      if (method === 'GET') {
        const list = await runComponentAction(() => components.list())
        sendJson(response, 200, {
          ok: true,
          directory: components.directory,
          components: list,
        })
        return
      }
      if (method === 'POST') {
        const body = asObject(await readJson(request))
        const component = await runComponentAction(() => components.create(body))
        sendJson(response, 201, { ok: true, component })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }
    if (parts.length === 3 && parts[2] === 'refresh') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const list = await runComponentAction(() => components.refresh())
      sendJson(response, 200, { ok: true, components: list })
      return
    }
    if (parts.length === 3) {
      const id = decodeURIComponent(parts[2]!)
      if (method === 'GET') {
        const component = await runComponentAction(() => components.get(id))
        if (component == null) {
          throw new HttpError(404, `component "${id}" does not exist`)
        }
        sendJson(response, 200, { ok: true, component })
        return
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = asObject(await readJson(request))
        const component = await runComponentAction(() =>
          components.update(id, body),
        )
        sendJson(response, 200, { ok: true, component })
        return
      }
      if (method === 'DELETE') {
        const removed = await runComponentAction(() => components.remove(id))
        if (!removed) {
          throw new HttpError(404, `component "${id}" does not exist`)
        }
        sendJson(response, 200, { ok: true })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }
    throw new HttpError(404, 'component route not found')
  }

  if (
    parts[1] === 'system' &&
    parts[2] === 'data-directory' &&
    parts.length === 3
  ) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    const directory = service.getDataDirectory()
    if (directory === undefined) {
      throw new HttpError(
        503,
        'data directory is not configured for this runtime',
        'data-directory-unavailable',
      )
    }
    sendJson(response, 200, { ok: true, path: directory })
    return
  }

  if (
    parts[1] === 'system' &&
    parts[2] === 'open-data-directory' &&
    parts.length === 3
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const directory = service.getDataDirectory()
    if (directory === undefined) {
      throw new HttpError(
        503,
        'data directory is not configured for this runtime',
        'data-directory-unavailable',
      )
    }
    try {
      await mkdir(directory, { recursive: true })
      await openDirectoryInFileManager(directory)
      sendJson(response, 200, { ok: true, path: directory })
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new HttpError(
        500,
        `failed to open data directory: ${message}`,
        'open-data-directory-failed',
      )
    }
  }

  if (parts[1] === 'fs' && parts[2] === 'directories' && parts.length === 3) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    const requested = url.searchParams.get('path')?.trim() ?? ''
    const target = resolve(requested !== '' ? requested : homedir())
    try {
      const entries = await readdir(target, { withFileTypes: true })
      const directories = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({
          name: entry.name,
          path: resolve(target, entry.name),
        }))
        .sort((left, right) => left.name.localeCompare(right.name))
      const parentPath = dirname(target)
      const roots: string[] = []
      if (process.platform === 'win32') {
        for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
          const root = `${letter}:\\`
          try {
            await access(root)
            roots.push(root)
          } catch {
            // Drive not available.
          }
        }
      } else {
        roots.push('/')
      }
      sendJson(response, 200, {
        ok: true,
        path: target,
        ...(parentPath !== target ? { parent: parentPath } : {}),
        directories,
        roots,
      })
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new HttpError(400, `cannot read directory "${target}": ${message}`, 'fs-directory-error')
    }
  }

  if (parts[1] === 'fs' && parts[2] === 'pick-directory' && parts.length === 3) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    if (process.platform !== 'win32') {
      throw new HttpError(
        501,
        'native directory picker is only available on Windows',
        'directory-picker-unsupported',
      )
    }
    const body = asObjectOrEmpty(await readJson(request))
    const initialPath =
      typeof body['initialPath'] === 'string' ? body['initialPath'].trim() : ''
    try {
      const path = await pickWindowsDirectory(initialPath)
      sendJson(response, 200, { ok: true, path })
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new HttpError(
        500,
        `failed to open directory picker: ${message}`,
        'directory-picker-failed',
      )
    }
  }

  if (parts[1] === 'fs' && parts[2] === 'excel-sheets' && parts.length === 3) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asObjectOrEmpty(await readJson(request))
    const path = typeof body['path'] === 'string' ? body['path'].trim() : ''
    if (path === '') {
      throw new HttpError(400, 'Excel path is required', 'invalid-path')
    }
    try {
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(path)
      sendJson(response, 200, {
        ok: true,
        sheets: workbook.worksheets.map((worksheet) => worksheet.name),
      })
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new HttpError(
        400,
        `cannot read Excel workbook: ${message}`,
        'excel-read-error',
      )
    }
  }

  if (parts[1] === 'fs' && parts[2] === 'upload-temp' && parts.length === 3) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const rawHeader = request.headers['x-file-name']
    const headerName = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader
    let decodedName = ''
    if (typeof headerName === 'string' && headerName.trim() !== '') {
      try {
        decodedName = decodeURIComponent(headerName.trim())
      } catch {
        decodedName = headerName.trim()
      }
    }
    const sanitized = basename(
      decodedName.replace(/\\/g, '/').split('/').pop() ?? '',
    )
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .trim()
    const fileName = sanitized.length > 0 ? sanitized : 'upload.bin'
    const dir = join(tmpdir(), 'datamarten-uploads', randomUUID())
    await mkdir(dir, { recursive: true })
    const target = join(dir, fileName)
    try {
      await pipeline(request, createWriteStream(target))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new HttpError(
        500,
        `failed to store uploaded file: ${message}`,
        'upload-failed',
      )
    }
    sendJson(response, 200, { ok: true, path: target })
    return
  }

  if (parts[1] === 'fs' && parts[2] === 'pick-file' && parts.length === 3) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    if (process.platform !== 'win32') {
      throw new HttpError(
        501,
        'native file picker is only available on Windows',
        'file-picker-unsupported',
      )
    }
    const body = asObjectOrEmpty(await readJson(request))
    const initialPath =
      typeof body['initialPath'] === 'string' ? body['initialPath'].trim() : ''
    const multiple = body['multiple'] === true
    const extensions = normalizePickerExtensions(body['extensions'])
    try {
      const paths = await pickWindowsFiles(initialPath, multiple, extensions)
      sendJson(response, 200, {
        ok: true,
        path: paths[0] ?? null,
        paths,
      })
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new HttpError(
        500,
        `failed to open file picker: ${message}`,
        'file-picker-failed',
      )
    }
  }

  if (parts[1] === 'mcp') {
    if (mcpService == null) {
      throw new HttpError(
        503,
        'MCP management is not configured on this runtime',
        'mcp-not-configured',
      )
    }
    if (parts.length === 2 && method === 'GET') {
      sendJson(response, 200, { ok: true, ...(await mcpService.list()) })
      return
    }
    if (parts[2] === 'servers' && parts.length === 3) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const server = await mcpService.createServer(
        body as Partial<McpServer> & { name: string },
      )
      sendJson(response, 201, { ok: true, server })
      return
    }
    if (parts[2] === 'servers' && parts.length === 4) {
      const id = decodeURIComponent(parts[3]!)
      if (method === 'PUT') {
        const body = asObjectOrEmpty(await readJson(request))
        const server = await mcpService.updateServer(
          id,
          body as Partial<McpServer>,
        )
        sendJson(response, 200, { ok: true, server })
        return
      }
      if (method === 'DELETE') {
        const deleted = await mcpService.deleteServer(id)
        sendJson(response, 200, { ok: true, deleted })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }
    if (
      parts[2] === 'servers' &&
      parts.length === 5 &&
      parts[4] === 'refresh'
    ) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const tools = await mcpService.refreshTools(parts[3]!)
      sendJson(response, 200, { ok: true, tools })
      return
    }
    if (
      parts[2] === 'servers' &&
      parts.length === 5 &&
      parts[4] === 'tools'
    ) {
      if (method !== 'GET') throw new HttpError(405, 'method not allowed')
      const tools = await mcpService.listTools(parts[3]!)
      sendJson(response, 200, { ok: true, tools })
      return
    }
    if (
      parts[2] === 'servers' &&
      parts.length === 5 &&
      parts[4] === 'call'
    ) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const result = await mcpService.callTool(
        parts[3]!,
        requireString(body, 'tool'),
        body['arguments'] != null && typeof body['arguments'] === 'object'
          ? (body['arguments'] as Record<string, unknown>)
          : {},
      )
      sendJson(response, 200, { ok: true, result })
      return
    }
    throw new HttpError(404, 'not found')
  }

  if (parts[1] === 'webapis') {
    if (webApiService == null) {
      throw new HttpError(
        503,
        'WebAPI management is not configured on this runtime',
        'webapi-not-configured',
      )
    }
    if (parts.length === 2 && method === 'GET') {
      sendJson(response, 200, { ok: true, ...(await webApiService.list()) })
      return
    }
    if (parts[2] === 'providers' && parts.length === 3) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const provider = await webApiService.createProvider(
        body as Partial<WebApiProvider> & { name: string },
      )
      sendJson(response, 201, { ok: true, provider })
      return
    }
    if (parts[2] === 'providers' && parts.length === 4) {
      const id = decodeURIComponent(parts[3]!)
      if (method === 'PUT') {
        const body = asObjectOrEmpty(await readJson(request))
        const provider = await webApiService.updateProvider(
          id,
          body as Partial<WebApiProvider>,
        )
        sendJson(response, 200, { ok: true, provider })
        return
      }
      if (method === 'DELETE') {
        const deleted = await webApiService.deleteProvider(id)
        sendJson(response, 200, { ok: true, deleted })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }
    if (parts[2] === 'methods' && parts.length === 3) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const apiMethod = await webApiService.createMethod(
        body as Partial<WebApiMethod> & {
          providerId: string
          name: string
        },
      )
      sendJson(response, 201, { ok: true, method: apiMethod })
      return
    }
    if (parts[2] === 'methods' && parts.length === 4) {
      const id = decodeURIComponent(parts[3]!)
      if (method === 'PUT') {
        const body = asObjectOrEmpty(await readJson(request))
        const previous = await webApiService.getMethod(id)
        const apiMethod = await webApiService.updateMethod(
          id,
          body as Partial<WebApiMethod>,
        )
        await service.syncApiMethodNodes(id, previous, apiMethod)
        sendJson(response, 200, { ok: true, method: apiMethod })
        return
      }
      if (method === 'DELETE') {
        const deleted = await webApiService.deleteMethod(id)
        sendJson(response, 200, { ok: true, deleted })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }
    throw new HttpError(404, 'not found')
  }

  if (
    parts[1] === 'tasks' &&
    parts[3] === 'authoring' &&
    parts[4] === 'chat' &&
    parts[5] === 'sessions'
  ) {
    if (authoringChat == null) {
      throw new HttpError(
        503,
        'authoring chat requires the Harness adapter editor bridge',
        'authoring-chat-not-configured',
      )
    }
    await authoringChat.ready?.()
    const taskId = decodeURIComponent(parts[2]!)
    if (parts.length === 6 && method === 'POST') {
      const body = asObjectOrEmpty(await readJson(request))
      const workflowId = requireString(body, 'workflowId')
      const session = await authoringChat.create(taskId, workflowId, {
        ...(body['fresh'] === true ? { fresh: true } : {}),
      })
      sendJson(response, 201, { ok: true, ...session })
      return
    }
    const sessionId = decodeURIComponent(parts[6] ?? '')
    if (
      parts.length === 8 &&
      parts[7] === 'model' &&
      (method === 'GET' || method === 'POST')
    ) {
      if (method === 'GET') {
        const selection = await authoringChat.model(sessionId)
        sendJson(response, 200, {
          ok: true,
          ...(selection !== undefined ? { selection } : {}),
        })
        return
      }
      const body = asObjectOrEmpty(await readJson(request))
      const selection = await authoringChat.selectModel(sessionId, {
        provider: requireString(body, 'provider'),
        model: requireString(body, 'model'),
        ...(typeof body['reasoningEffort'] === 'string'
          ? { reasoningEffort: body['reasoningEffort'] }
          : {}),
      })
      sendJson(response, 200, { ok: true, selection })
      return
    }
    if (
      parts.length === 8 &&
      parts[7] === 'file-access' &&
      (method === 'GET' || method === 'POST')
    ) {
      if (method === 'GET') {
        const access =
          authoringChat.fileAccess == null
            ? ({ mode: 'read' } as const)
            : await authoringChat.fileAccess(sessionId)
        sendJson(response, 200, { ok: true, fileAccess: access })
        return
      }
      const setter = authoringChat.setFileAccess
      if (setter == null) {
        throw new HttpError(
          501,
          'local file access is not supported by this adapter',
        )
      }
      const body = asObjectOrEmpty(await readJson(request))
      const access = await setter.call(
        authoringChat,
        sessionId,
        parseFileAccess(body),
      )
      sendJson(response, 200, { ok: true, fileAccess: access })
      return
    }
    if (
      parts.length === 8 &&
      parts[7] === 'messages' &&
      method === 'POST'
    ) {
      const body = asObjectOrEmpty(await readJson(request, 20_000_000))
      const attachments = Array.isArray(body['attachments'])
        ? body['attachments'].map((item) => {
            const attachment = asObject(item)
            return {
              name: requireString(attachment, 'name'),
              data: requireString(attachment, 'data'),
              ...(typeof attachment['mediaType'] === 'string'
                ? { mediaType: attachment['mediaType'] }
                : {}),
            }
          })
        : undefined
      const rawContext =
        body['context'] != null && typeof body['context'] === 'object'
          ? (body['context'] as Record<string, unknown>)
          : {}
      await authoringChat.send(
        sessionId,
        requireString(body, 'text'),
        attachments,
        {
          ...(typeof rawContext['taskName'] === 'string'
            ? { taskName: rawContext['taskName'] }
            : {}),
          ...(typeof rawContext['taskTitle'] === 'string'
            ? { taskTitle: rawContext['taskTitle'] }
            : {}),
          ...(typeof rawContext['workflowId'] === 'string'
            ? { workflowId: rawContext['workflowId'] }
            : {}),
          ...(typeof rawContext['workflowName'] === 'string'
            ? { workflowName: rawContext['workflowName'] }
            : {}),
          ...(typeof rawContext['selectedNodeId'] === 'string'
            ? { selectedNodeId: rawContext['selectedNodeId'] }
            : {}),
          ...(typeof rawContext['selectedNodeName'] === 'string'
            ? { selectedNodeName: rawContext['selectedNodeName'] }
            : {}),
          ...(typeof rawContext['selectedNodeType'] === 'string'
            ? { selectedNodeType: rawContext['selectedNodeType'] }
            : {}),
          ...(typeof rawContext['autoApply'] === 'boolean'
            ? { autoApply: rawContext['autoApply'] }
            : {}),
        },
      )
      sendJson(response, 202, { ok: true })
      return
    }
    if (
      parts.length === 8 &&
      parts[7] === 'stop' &&
      method === 'POST'
    ) {
      await authoringChat.stop?.(sessionId)
      sendJson(response, 200, { ok: true })
      return
    }
    if (
      parts.length === 9 &&
      parts[7] === 'events' &&
      parts[8] === 'poll' &&
      method === 'GET'
    ) {
      const after = Number(url.searchParams.get('after') ?? '0')
      const events = authoringChat.poll(
        sessionId,
        Number.isFinite(after) ? after : 0,
      )
      sendJson(response, 200, { ok: true, events })
      return
    }
    if (parts.length === 8 && parts[7] === 'events' && method === 'GET') {
      response.writeHead(200, {
        ...corsHeaders,
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      })
      response.write(': connected\n\n')
      const unsubscribe = authoringChat.subscribe(sessionId, (event) => {
        response.write(`data: ${JSON.stringify(event)}\n\n`)
      })
      const heartbeat = setInterval(() => {
        response.write(': ping\n\n')
      }, 15_000)
      const cleanup = (): void => {
        clearInterval(heartbeat)
        unsubscribe()
      }
      request.once('close', cleanup)
      return
    }
    if (parts.length === 7 && method === 'DELETE') {
      await authoringChat.close(sessionId)
      sendJson(response, 200, { ok: true })
      return
    }
    throw new HttpError(404, 'not found')
  }

  if (
    parts[1] === 'tasks' &&
    parts.length === 5 &&
    parts[3] === 'authoring'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    if (authoring == null) {
      throw new HttpError(
        503,
        'authoring requires an AgentRuntime: start through the Harness adapter editor API, or inject an authoringService into this server',
        'authoring-not-configured',
      )
    }
    const taskId = decodeURIComponent(parts[2]!)
    const action = parts[4]
    const body = asObject(await readJson(request, 1_000_000))
    if (action === 'plan') {
      const plan = await authoring.plan({
        taskId,
        goal: requireString(body, 'goal'),
        ...(optionalString(body, 'workflowId') !== undefined
          ? { workflowId: optionalString(body, 'workflowId')! }
          : {}),
        ...(optionalString(body, 'preset') !== undefined
          ? { preset: optionalString(body, 'preset')! }
          : {}),
        ...(optionalString(body, 'provider') !== undefined
          ? { provider: optionalString(body, 'provider')! }
          : {}),
        ...(optionalString(body, 'model') !== undefined
          ? { model: optionalString(body, 'model')! }
          : {}),
        ...optionalInteger(body, 'maxSteps'),
        ...optionalInteger(body, 'maxRounds'),
        ...(Array.isArray(body['issues'])
          ? {
              issues: body['issues'].filter(
                (issue): issue is string => typeof issue === 'string',
              ),
            }
          : {}),
      })
      sendJson(response, 200, { ok: true, plan })
      return
    }
    if (action === 'apply') {
      const planId = requireString(body, 'planId')
      const expectedRevision = requireRevision(body)
      const stored = authoring.getPlan(planId)
      if (stored === undefined || stored.taskId !== taskId) {
        throw new HttpError(404, 'plan not found')
      }
      if (stored.appliedAt !== undefined) {
        throw new HttpError(
          409,
          '该计划已经应用，无需重复应用。',
          'authoring-plan-applied',
        )
      }
      const result = await authoring.apply(planId, { expectedRevision })
      sendJson(response, 200, {
        ok: true,
        planId,
        taskId: result.taskId,
        workflowId: result.workflowId,
        revision: result.revision,
        diff: result.round.diff,
        diffText: result.round.diffText,
      })
      return
    }
    if (action === 'undo') {
      const workflowId = optionalString(body, 'workflowId')
      const result = await authoring.undoLast(taskId, workflowId).catch(
        (error: unknown) => {
          throw new HttpError(
            409,
            error instanceof Error ? error.message : String(error),
            'authoring-no-round',
          )
        },
      )
      sendJson(response, 200, {
        ok: true,
        taskId: result.taskId,
        workflowId: result.workflowId,
        revision: result.revision,
        diff: result.diff,
        diffText: renderWorkflowDiff(result.diff),
      })
      return
    }
    throw new HttpError(404, 'not found')
  }

  if (
    parts[1] === 'tasks' &&
    parts.length === 3 &&
    parts[2] === 'quick-create'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    if (pageTitleFetcher === undefined) {
      throw new HttpError(
        503,
        'quick task creation requires a Playwright page-title fetcher',
        'page-title-fetcher-not-configured',
      )
    }
    const body = asObject(await readJson(request))
    const targetUrl = requireString(body, 'url').trim()
    let fetched: PageTitleResult
    try {
      fetched = await pageTitleFetcher(targetUrl)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error)
      throw new HttpError(
        400,
        `无法打开目标页面：${stripAnsi(message)}`,
        'quick-create-failed',
      )
    }
    const finalUrl = fetched.finalUrl?.trim() || targetUrl
    const pageTitle = fetched.title?.trim() ?? ''
    const title =
      pageTitle.length > 0
        ? pageTitle
        : quickTaskBaseName(finalUrl) || '新任务'
    const existingNames = new Set(
      (await service.listTasks()).map((task) => task.name),
    )
    const baseName = quickTaskBaseName(finalUrl)
    const name = uniqueQuickTaskName(baseName, existingNames)
    const partitionId = optionalString(body, 'partitionId')
    const task = await service.createTask({
      name,
      title,
      description: `目标地址：${finalUrl}`,
      ...(partitionId !== undefined ? { partitionId } : {}),
    })
    sendJson(response, 201, {
      ok: true,
      task,
      page: { url: targetUrl, finalUrl, title: pageTitle },
    })
    return
  }

  if (parts[1] === 'tasks' && parts.length === 2) {
    if (method === 'GET') {
      sendJson(response, 200, { ok: true, tasks: await service.listTasks() })
      return
    }
    if (method === 'POST') {
      const body = asObject(await readJson(request))
      const task = await service.createTask({
        name: requireString(body, 'name'),
        ...(optionalString(body, 'title') !== undefined
          ? { title: optionalString(body, 'title')! }
          : {}),
        ...(optionalString(body, 'description') !== undefined
          ? { description: optionalString(body, 'description')! }
          : {}),
        ...(optionalString(body, 'workflowName') !== undefined
          ? { workflowName: optionalString(body, 'workflowName')! }
          : {}),
        ...(optionalString(body, 'id') !== undefined
          ? { id: optionalString(body, 'id')! }
          : {}),
        ...(optionalString(body, 'partitionId') !== undefined
          ? { partitionId: optionalString(body, 'partitionId')! }
          : {}),
      })
      sendJson(response, 201, { ok: true, task })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts[1] === 'partitions' && parts.length === 2) {
    if (method === 'GET') {
      sendJson(response, 200, {
        ok: true,
        partitions: await service.listPartitions(),
      })
      return
    }
    if (method === 'POST') {
      const body = asObject(await readJson(request))
      const partition = await service.createPartition({
        name: requireString(body, 'name'),
        ...(optionalString(body, 'description') !== undefined
          ? { description: optionalString(body, 'description')! }
          : {}),
        ...(optionalString(body, 'id') !== undefined
          ? { id: optionalString(body, 'id')! }
          : {}),
      })
      sendJson(response, 201, { ok: true, partition })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts[1] === 'partitions' && parts.length === 3) {
    const partitionId = parts[2]!
    if (method === 'PATCH') {
      const body = asObjectOrEmpty(await readJson(request))
      const partition = await service.updatePartition(partitionId, {
        ...(optionalString(body, 'name') !== undefined
          ? { name: optionalString(body, 'name')! }
          : {}),
        ...(optionalString(body, 'description') !== undefined
          ? { description: optionalString(body, 'description')! }
          : {}),
      })
      sendJson(response, 200, { ok: true, partition })
      return
    }
    if (method === 'DELETE') {
      const deleted = await service.deletePartition(partitionId)
      sendJson(response, 200, { ok: true, deleted })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (
    parts[1] === 'tasks' &&
    parts.length === 4 &&
    parts[2] === 'import' &&
    parts[3] === 'preview'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asObject(await readJson(request, 30_000_000))
    if (typeof body['document'] !== 'object' || body['document'] === null) {
      throw new HttpError(400, '"document" must be an object')
    }
    const preview = await service.previewImport(body['document'])
    sendJson(response, 200, { ok: true, preview })
    return
  }

  if (parts[1] === 'tasks' && parts.length === 3 && parts[2] === 'import') {
    if (method === 'POST') {
      const body = asObject(await readJson(request, 30_000_000))
      if (typeof body['document'] !== 'object' || body['document'] === null) {
        throw new HttpError(400, '"document" must be an object')
      }
      const task = await service.importTask({
        document: body['document'],
        ...(optionalString(body, 'name') !== undefined
          ? { name: optionalString(body, 'name')! }
          : {}),
        ...(optionalString(body, 'id') !== undefined
          ? { id: optionalString(body, 'id')! }
          : {}),
        ...(optionalString(body, 'partitionId') !== undefined
          ? { partitionId: optionalString(body, 'partitionId')! }
          : {}),
        ...(body['resourceMode'] === 'sync'
          ? { resourceMode: 'sync' as const }
          : body['resourceMode'] === 'merge'
          ? { resourceMode: 'merge' as const }
          : {}),
      })
      sendJson(response, 201, { ok: true, task })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts[1] === 'tasks' && parts.length === 3 && parts[2] === 'order') {
    if (method === 'POST') {
      const body = asObject(await readJson(request))
      const taskIds = body['taskIds']
      if (
        !Array.isArray(taskIds) ||
        taskIds.some((item) => typeof item !== 'string')
      ) {
        throw new HttpError(400, '"taskIds" must be an array of strings')
      }
      const tasks = await service.reorderTasks(taskIds as string[])
      sendJson(response, 200, { ok: true, tasks })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts[1] === 'tasks' && parts.length >= 3) {
    const taskId = parts[2]!
    if (parts.length === 3) {
      if (method === 'GET') {
        sendJson(response, 200, {
          ok: true,
          task: await service.getTask(taskId),
        })
        return
      }
      if (method === 'PATCH') {
        const body = asObject(await readJson(request))
        const task = await service.updateTask(taskId, {
          ...(typeof body['name'] === 'string' ? { name: body['name'] } : {}),
          ...(body['title'] === null || typeof body['title'] === 'string'
            ? { title: body['title'] as string | null }
            : {}),
          ...(body['description'] === null ||
          typeof body['description'] === 'string'
            ? { description: body['description'] as string | null }
            : {}),
          ...(Array.isArray(body['inputParams'])
            ? { inputParams: body['inputParams'] as never }
            : {}),
          ...(Array.isArray(body['outputParams'])
            ? { outputParams: body['outputParams'] as never }
            : {}),
        })
        sendJson(response, 200, { ok: true, task })
        return
      }
      if (method === 'DELETE') {
        const deleted = await service.deleteTask(taskId)
        sendJson(response, 200, { ok: true, deleted })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }

    if (
      parts.length === 4 &&
      parts[3] === 'tables' &&
      method === 'GET'
    ) {
      const tables = await service.listTaskTables(taskId)
      sendJson(response, 200, { ok: true, tables })
      return
    }

    if (parts.length === 4 && parts[3] === 'tables' && method === 'POST') {
      const body = asObject(await readJson(request))
      const name =
        typeof body['name'] === 'string' && body['name'].trim() !== ''
          ? body['name']
          : requireString(body, 'id')
      const fields = tableFields(body['fields'])
      const table = await service.createTaskTable(taskId, name, fields)
      sendJson(response, 201, { ok: true, table })
      return
    }

    if (parts.length === 5 && parts[3] === 'tables' && method === 'PATCH') {
      const body = asObject(await readJson(request))
      const tableId = decodeURIComponent(parts[4]!)
      if (typeof body['name'] === 'string') {
        const table = await service.renameTaskTableName(
          taskId,
          tableId,
          body['name'],
        )
        sendJson(response, 200, { ok: true, table })
        return
      }
      const table = await service.renameTaskTable(
        taskId,
        tableId,
        requireString(body, 'id'),
        body['syncNodes'] !== false,
      )
      sendJson(response, 200, { ok: true, table })
      return
    }

    if (parts.length === 5 && parts[3] === 'tables' && method === 'DELETE') {
      await service.deleteTaskTable(taskId, decodeURIComponent(parts[4]!))
      sendJson(response, 200, { ok: true, deleted: true })
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'tables' &&
      parts[5] === 'cursor' &&
      (method === 'POST' || method === 'DELETE')
    ) {
      let rowId: number | undefined
      if (method === 'POST') {
        const body = asObject(await readJson(request))
        const value = body['rowId']
        if (value === null) {
          rowId = undefined
        } else if (typeof value === 'number' && Number.isFinite(value)) {
          rowId = value
        } else {
          throw new HttpError(400, '"rowId" must be a number or null')
        }
      }
      const table = await service.setTaskTableCursor(
        taskId,
        decodeURIComponent(parts[4]!),
        rowId,
      )
      sendJson(response, 200, { ok: true, table })
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'tables' &&
      parts[5] === 'fields' &&
      method === 'PUT'
    ) {
      const body = asObject(await readJson(request))
      const table = await service.updateTaskTableFields(
        taskId,
        decodeURIComponent(parts[4]!),
        tableFields(body['fields']),
      )
      sendJson(response, 200, { ok: true, table })
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'tables' &&
      parts[5] === 'clear' &&
      method === 'POST'
    ) {
      await service.clearTaskTable(taskId, decodeURIComponent(parts[4]!))
      sendJson(response, 200, { ok: true, cleared: true })
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'tables' &&
      parts[5] === 'records' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request))
      if (!Array.isArray(body['rows'])) {
        throw new HttpError(400, '"rows" must be an array')
      }
      const keyFields = Array.isArray(body['keyFields'])
        ? body['keyFields'].filter(
            (item): item is string => typeof item === 'string',
          )
        : []
      const written = await service.writeTaskTableRecords(
        taskId,
        decodeURIComponent(parts[4]!),
        body['rows'] as Array<Record<string, unknown>>,
        keyFields,
      )
      sendJson(response, 200, { ok: true, written })
      return
    }

    if (
      parts.length === 7 &&
      parts[3] === 'tables' &&
      parts[5] === 'rows' &&
      parts[6] === 'delete' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request))
      if (!Array.isArray(body['rowIds'])) {
        throw new HttpError(400, '"rowIds" must be an array')
      }
      const deleted = await service.deleteTaskTableRows(
        taskId,
        decodeURIComponent(parts[4]!),
        body['rowIds'].filter(
          (item): item is number => typeof item === 'number',
        ),
      )
      sendJson(response, 200, { ok: true, deleted })
      return
    }

    if (
      parts.length === 7 &&
      parts[3] === 'tables' &&
      parts[5] === 'rows' &&
      method === 'PATCH'
    ) {
      const rowId = Number(parts[6])
      if (!Number.isFinite(rowId)) {
        throw new HttpError(400, 'row id must be a number')
      }
      const body = asObject(await readJson(request))
      const row = asObject(body['row'])
      const updated = await service.updateTaskTableRow(
        taskId,
        decodeURIComponent(parts[4]!),
        rowId,
        row,
      )
      sendJson(response, 200, { ok: true, updated })
      return
    }

    if (
      parts.length === 7 &&
      parts[3] === 'tables' &&
      parts[5] === 'records' &&
      parts[6] === 'delete' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request))
      if (!Array.isArray(body['keys'])) {
        throw new HttpError(400, '"keys" must be an array')
      }
      const keyFields = Array.isArray(body['keyFields'])
        ? body['keyFields'].filter(
            (item): item is string => typeof item === 'string',
          )
        : []
      const deleted = await service.deleteTaskTableRecords(
        taskId,
        decodeURIComponent(parts[4]!),
        body['keys'] as Array<Record<string, unknown>>,
        keyFields,
      )
      sendJson(response, 200, { ok: true, deleted })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'tables' &&
      parts[4] === 'restore' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request, 200_000_000))
      if (!Array.isArray(body['tables'])) {
        throw new HttpError(400, '"tables" must be an array')
      }
      const tables = body['tables'].map((item) => {
        const record = asObject(item)
        const fields = record['fields']
        const rows = record['rows']
        if (!Array.isArray(fields) || !Array.isArray(rows)) {
          throw new HttpError(
            400,
            '"fields" and "rows" must be arrays',
          )
        }
        return {
          id: requireString(record, 'id'),
          ...(typeof record['name'] === 'string'
            ? { name: record['name'] }
            : {}),
          fields: fields as Array<{
            name: string
            valueType: string
            isPrimaryKey?: boolean
          }>,
          rows: rows as Array<Record<string, unknown>>,
          ...(typeof record['cursorRowId'] === 'number'
            ? { cursorRowId: Math.trunc(record['cursorRowId']) }
            : {}),
        }
      })
      const result = await service.restoreTaskTables(taskId, tables)
      sendJson(response, 200, { ok: true, ...result })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'tables' &&
      parts[4] === 'sync' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request, 200_000_000))
      if (!Array.isArray(body['tables'])) {
        throw new HttpError(400, '"tables" must be an array')
      }
      const tables = body['tables'].map((item) => {
        const record = asObject(item)
        const fields = record['fields']
        const rows = record['rows']
        if (!Array.isArray(fields) || !Array.isArray(rows)) {
          throw new HttpError(400, '"fields" and "rows" must be arrays')
        }
        return {
          id: requireString(record, 'id'),
          ...(typeof record['name'] === 'string'
            ? { name: record['name'] }
            : {}),
          fields: fields as Array<{
            name: string
            valueType: string
            isPrimaryKey?: boolean
          }>,
          rows: rows as Array<Record<string, unknown>>,
          ...(typeof record['cursorRowId'] === 'number'
            ? { cursorRowId: Math.trunc(record['cursorRowId']) }
            : {}),
        }
      })
      const result = await service.syncTaskTables(taskId, tables, {
        overwriteRecords: body['overwriteRecords'] === true,
      })
      sendJson(response, 200, { ok: true, ...result })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'tables' &&
      parts[4] === 'import-legacy' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request, 50_000_000))
      if (!Array.isArray(body['tables'])) {
        throw new HttpError(400, '"tables" must be an array')
      }
      const databaseBase64 = body['databaseBase64']
      if (
        databaseBase64 !== undefined &&
        typeof databaseBase64 !== 'string'
      ) {
        throw new HttpError(400, '"databaseBase64" must be a string')
      }
      const result = await service.importTaskTables(taskId, {
        tables: body['tables'] as Array<{
          id: string
          name: string
          fields: Array<{
            name: string
            dataType?: string
            isPrimaryKey?: boolean
          }>
        }>,
        ...(typeof databaseBase64 === 'string'
          ? { databaseBase64 }
          : {}),
        ...(body['replace'] === true ? { replace: true } : {}),
      })
      sendJson(response, 200, { ok: true, ...result })
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'tables' &&
      parts[4] === 'import-legacy' &&
      parts[5] === 'stream' &&
      method === 'POST'
    ) {
      const body = asObject(await readJson(request, 50_000_000))
      if (!Array.isArray(body['tables'])) {
        throw new HttpError(400, '"tables" must be an array')
      }
      const databaseBase64 = body['databaseBase64']
      if (
        databaseBase64 !== undefined &&
        typeof databaseBase64 !== 'string'
      ) {
        throw new HttpError(400, '"databaseBase64" must be a string')
      }
      response.writeHead(200, {
        ...corsHeaders,
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-cache',
      })
      const controller = new AbortController()
      response.on('close', () => controller.abort())
      const write = (line: unknown) => {
        if (response.writableEnded) return
        response.write(`${JSON.stringify(line)}\n`)
      }
      try {
        const result = await service.importTaskTables(taskId, {
          tables: body['tables'] as Array<{
            id: string
            name: string
            fields: Array<{
              name: string
              dataType?: string
              isPrimaryKey?: boolean
            }>
          }>,
          ...(typeof databaseBase64 === 'string'
            ? { databaseBase64 }
            : {}),
          ...(body['replace'] === true ? { replace: true } : {}),
          signal: controller.signal,
          onProgress: (table) => write({ type: 'table', ...table }),
        })
        write({ type: 'done', tables: result.tables })
      } catch (error) {
        write({
          type: 'error',
          message:
            error instanceof WorkflowServiceError
              ? error.message
              : String(error),
        })
      }
      response.end()
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'tables' &&
      parts[5] === 'records' &&
      method === 'GET'
    ) {
      const limit = url.searchParams.get('limit')
      const offset = url.searchParams.get('offset')
      const search = url.searchParams.get('q')
      const sort = url.searchParams.get('sort')
      const direction = url.searchParams.get('direction')
      const filtersRaw = url.searchParams.get('filters')
      const allowedOperators = new Set<TaskTableFilterOperator>([
        'contains',
        'equals',
        'notEquals',
        'gt',
        'gte',
        'lt',
        'lte',
        'empty',
        'notEmpty',
      ])
      let filters: TaskTableFilter[] | undefined
      if (filtersRaw != null && filtersRaw.length > 0) {
        try {
          const parsed: unknown = JSON.parse(filtersRaw)
          if (Array.isArray(parsed)) {
            filters = parsed
              .filter(
                (item): item is { field: string; value: string } =>
                  typeof item === 'object' &&
                  item !== null &&
                  typeof (item as { field?: unknown }).field === 'string' &&
                  typeof (item as { value?: unknown }).value === 'string',
              )
              .map((item) => {
                const operator = (item as { operator?: unknown }).operator
                return {
                  field: item.field,
                  value: item.value,
                  ...(typeof operator === 'string' &&
                  allowedOperators.has(operator as TaskTableFilterOperator)
                    ? {
                        operator: operator as TaskTableFilterOperator,
                      }
                    : {}),
                }
              })
          }
        } catch {
          throw new HttpError(400, '"filters" must be valid JSON')
        }
      }
      const page = await service.readTaskTableRecords(
        taskId,
        decodeURIComponent(parts[4]!),
        {
          ...(limit != null ? { limit: Number(limit) } : {}),
          ...(offset != null ? { offset: Number(offset) } : {}),
          ...(search != null && search.length > 0 ? { search } : {}),
          ...(sort != null && sort.length > 0 ? { sort } : {}),
          ...(direction === 'asc' || direction === 'desc'
            ? { direction }
            : {}),
          ...(filters !== undefined && filters.length > 0
            ? { filters }
            : {}),
        },
      )
      sendJson(response, 200, { ok: true, ...page })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'import-issues' &&
      parts[4] === 'undo' &&
      method === 'POST'
    ) {
      const body = asObjectOrEmpty(await readJson(request))
      const index = body['index']
      const count = body['count']
      if (
        index !== undefined &&
        (typeof index !== 'number' ||
          !Number.isInteger(index) ||
          index < 0)
      ) {
        throw new HttpError(400, '"index" must be a non-negative integer')
      }
      if (
        count !== undefined &&
        (typeof count !== 'number' ||
          !Number.isInteger(count) ||
          count < 1)
      ) {
        throw new HttpError(400, '"count" must be a positive integer')
      }
      const task = await service.undoImportIssue(
        taskId,
        typeof index === 'number' ? index : undefined,
        typeof count === 'number' ? count : undefined,
      )
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'import-issues' &&
      parts[4] === 'placeholder-all' &&
      method === 'POST'
    ) {
      const body = asObjectOrEmpty(await readJson(request))
      const indexesRaw = body['indexes']
      let indexes: number[] | undefined
      if (indexesRaw !== undefined) {
        if (
          !Array.isArray(indexesRaw) ||
          indexesRaw.some(
            (index) =>
              typeof index !== 'number' ||
              !Number.isInteger(index) ||
              index < 0,
          )
        ) {
          throw new HttpError(
            400,
            '"indexes" must be an array of non-negative integers',
          )
        }
        indexes = indexesRaw as number[]
      }
      const task = await service.createPlaceholdersForIssues(taskId, {
        ...(optionalString(body, 'typeKey') !== undefined
          ? { typeKey: optionalString(body, 'typeKey')! }
          : {}),
        ...(indexes !== undefined ? { indexes } : {}),
      })
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'import-issues' &&
      parts[4] === 'clear' &&
      method === 'POST'
    ) {
      const body = asObjectOrEmpty(await readJson(request))
      const indexesRaw = body['indexes']
      let indexes: number[] | undefined
      if (indexesRaw !== undefined) {
        if (
          !Array.isArray(indexesRaw) ||
          indexesRaw.some(
            (index) =>
              typeof index !== 'number' ||
              !Number.isInteger(index) ||
              index < 0,
          )
        ) {
          throw new HttpError(
            400,
            '"indexes" must be an array of non-negative integers',
          )
        }
        indexes = indexesRaw as number[]
      }
      const task = await service.clearImportIssues(taskId, indexes)
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (
      parts.length === 6 &&
      parts[3] === 'import' &&
      parts[4] === 'undo' &&
      parts[5] === 'preview' &&
      method === 'POST'
    ) {
      const body = asObjectOrEmpty(await readJson(request))
      const index = body['index']
      if (
        index !== undefined &&
        (typeof index !== 'number' ||
          !Number.isInteger(index) ||
          index < 0)
      ) {
        throw new HttpError(400, '"index" must be a non-negative integer')
      }
      const impact = await service.inspectImportedTaskUndo(
        taskId,
        typeof index === 'number' ? index : undefined,
      )
      sendJson(response, 200, { ok: true, impact })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'import' &&
      parts[4] === 'undo' &&
      method === 'POST'
    ) {
      const body = asObjectOrEmpty(await readJson(request))
      const index = body['index']
      if (
        index !== undefined &&
        (typeof index !== 'number' ||
          !Number.isInteger(index) ||
          index < 0)
      ) {
        throw new HttpError(400, '"index" must be a non-negative integer')
      }
      const task = await service.undoImportedTaskUpdate(
        taskId,
        typeof index === 'number' ? index : undefined,
      )
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'import' &&
      parts[4] === 'preview'
    ) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request, 30_000_000))
      if (typeof body['document'] !== 'object' || body['document'] === null) {
        throw new HttpError(400, '"document" must be an object')
      }
      const preview = await service.previewReplaceImportedTask(
        taskId,
        body['document'],
      )
      sendJson(response, 200, { ok: true, preview })
      return
    }

    if (parts.length === 4 && parts[3] === 'import') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request, 30_000_000))
      if (typeof body['document'] !== 'object' || body['document'] === null) {
        throw new HttpError(400, '"document" must be an object')
      }
      const workflowIds = body['workflowIds']
      if (
        workflowIds !== undefined &&
        (!Array.isArray(workflowIds) ||
          workflowIds.some((item) => typeof item !== 'string'))
      ) {
        throw new HttpError(400, '"workflowIds" must be an array of strings')
      }
      const nodeSelectionsRaw = body['nodeSelections']
      let nodeSelections:
        | Array<{ workflowId: string; nodeIds: string[] }>
        | undefined
      if (nodeSelectionsRaw !== undefined) {
        if (!Array.isArray(nodeSelectionsRaw)) {
          throw new HttpError(400, '"nodeSelections" must be an array')
        }
        nodeSelections = nodeSelectionsRaw.map((item) => {
          const record = asObject(item)
          const workflowId = requireString(record, 'workflowId')
          const nodeIds = record['nodeIds']
          if (
            !Array.isArray(nodeIds) ||
            nodeIds.some((nodeId) => typeof nodeId !== 'string')
          ) {
            throw new HttpError(
              400,
              '"nodeIds" must be an array of strings',
            )
          }
          return { workflowId, nodeIds: nodeIds as string[] }
        })
      }
      const connectionSelectionsRaw = body['connectionSelections']
      let connectionSelections:
        | Array<{ workflowId: string; connectionIds: string[] }>
        | undefined
      if (connectionSelectionsRaw !== undefined) {
        if (!Array.isArray(connectionSelectionsRaw)) {
          throw new HttpError(400, '"connectionSelections" must be an array')
        }
        connectionSelections = connectionSelectionsRaw.map((item) => {
          const record = asObject(item)
          const workflowId = requireString(record, 'workflowId')
          const connectionIds = record['connectionIds']
          if (
            !Array.isArray(connectionIds) ||
            connectionIds.some(
              (connectionId) => typeof connectionId !== 'string',
            )
          ) {
            throw new HttpError(
              400,
              '"connectionIds" must be an array of strings',
            )
          }
          return {
            workflowId,
            connectionIds: connectionIds as string[],
          }
        })
      }
      const task = await service.replaceImportedTask(taskId, {
        document: body['document'],
        ...(optionalString(body, 'name') !== undefined
          ? { name: optionalString(body, 'name')! }
          : {}),
        ...(Array.isArray(workflowIds)
          ? { workflowIds: workflowIds as string[] }
          : {}),
        ...(nodeSelections !== undefined ? { nodeSelections } : {}),
        ...(connectionSelections !== undefined
          ? { connectionSelections }
          : {}),
        ...(body['resourceMode'] === 'sync'
          ? { resourceMode: 'sync' as const }
          : body['resourceMode'] === 'merge'
          ? { resourceMode: 'merge' as const }
          : {}),
      })
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (parts.length === 5 && parts[3] === 'import-issues' && method === 'POST') {
      const index = Number(parts[4])
      if (!Number.isInteger(index) || index < 0) {
        throw new HttpError(400, 'issue index must be a non-negative integer')
      }
      const body = asObject(await readJson(request))
      const action = body['action']
      if (action !== 'placeholder' && action !== 'dismiss') {
        throw new HttpError(400, '"action" must be "placeholder" or "dismiss"')
      }
      const result = await service.resolveImportIssue(taskId, index, {
        action,
        ...(optionalString(body, 'typeKey') !== undefined
          ? { typeKey: optionalString(body, 'typeKey')! }
          : {}),
        ...(optionalString(body, 'script') !== undefined
          ? { script: optionalString(body, 'script')! }
          : {}),
      })
      sendJson(response, 200, { ok: true, ...result })
      return
    }

    if (parts.length === 4 && parts[3] === 'export') {
      if (method !== 'GET') throw new HttpError(405, 'method not allowed')
      const document = await service.exportTask(taskId)
      sendJson(response, 200, { ok: true, document })
      return
    }

    if (parts.length === 4 && parts[3] === 'input-params') {
      if (method === 'GET') {
        const task = await service.getTask(taskId)
        sendJson(response, 200, {
          ok: true,
          inputParams: task.inputParams ?? [],
        })
        return
      }
      if (method === 'PUT') {
        const body = asObject(await readJson(request))
        const inputParams = body['inputParams']
        if (!Array.isArray(inputParams)) {
          throw new HttpError(400, '"inputParams" must be an array')
        }
        const task = await service.setTaskInputParams(
          taskId,
          inputParams as never,
        )
        sendJson(response, 200, { ok: true, task })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }

    if (parts.length === 4 && parts[3] === 'variables') {
      if (method === 'GET') {
        const task = await service.getTask(taskId)
        sendJson(response, 200, {
          ok: true,
          variables: task.variables ?? [],
          inputParams: task.inputParams ?? [],
        })
        return
      }
      if (method === 'PUT') {
        const body = asObject(await readJson(request))
        const variables = body['variables']
        if (!Array.isArray(variables)) {
          throw new HttpError(400, '"variables" must be an array')
        }
        const task = await service.setTaskVariables(taskId, variables)
        sendJson(response, 200, { ok: true, task })
        return
      }
      throw new HttpError(405, 'method not allowed')
    }

    if (parts.length === 4 && parts[3] === 'active-workflow') {
      if (method !== 'PUT') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request))
      const task = await service.setActiveWorkflow(
        taskId,
        requireString(body, 'workflowId'),
      )
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (
      parts.length === 5 &&
      parts[3] === 'counters' &&
      parts[4] === 'reset'
    ) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request))
      const reset = await service.resetRunCounter(
        taskId,
        requireString(body, 'runId'),
        requireString(body, 'nodeId'),
      )
      sendJson(response, 200, { ok: true, reset })
      return
    }

    if (parts.length === 4 && parts[3] === 'duplicate') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const task = await service.duplicateTask(taskId, {
        ...(optionalString(body, 'name') !== undefined
          ? { name: optionalString(body, 'name')! }
          : {}),
        ...(optionalString(body, 'id') !== undefined
          ? { id: optionalString(body, 'id')! }
          : {}),
      })
      sendJson(response, 201, { ok: true, task })
      return
    }

    if (parts.length === 4 && parts[3] === 'move') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const partitionId = optionalString(body, 'partitionId')
      const task = await service.moveTask(taskId, partitionId)
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (parts.length === 4 && parts[3] === 'browser-settings') {
      if (method !== 'PATCH') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request))
      const task = await service.updateBrowserSettings(taskId, {
        showBrowserWindow: body['showBrowserWindow'] !== false,
        isolatedBrowser: body['isolatedBrowser'] === true,
      })
      sendJson(response, 200, { ok: true, task })
      return
    }

    if (parts[3] !== 'workflows') {
      throw new HttpError(404, 'not found')
    }
    if (parts.length === 4) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request))
      const workflow = await service.createWorkflow(taskId, {
        name: requireString(body, 'name'),
        ...(optionalString(body, 'id') !== undefined
          ? { id: optionalString(body, 'id')! }
          : {}),
      })
      sendJson(response, 201, { ok: true, workflow })
      return
    }

    if (parts.length === 5 && parts[4] === 'reorder') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const workflows = await service.reorderWorkflows(
        taskId,
        requireStringArray(body, 'workflowIds'),
      )
      sendJson(response, 200, { ok: true, workflows })
      return
    }

    const workflowId = parts[4]!
    if (parts.length === 5) {
      if (method === 'PATCH') {
        const body = asObject(await readJson(request))
        const rawDescription = body['description']
        const description =
          rawDescription === null || typeof rawDescription === 'string'
            ? rawDescription
            : undefined
        const workflow = await service.renameWorkflow(
          taskId,
          workflowId,
          requireString(body, 'name'),
          description,
        )
        sendJson(response, 200, { ok: true, workflow })
        return
      }
      if (method === 'DELETE') {
        const result = await service.deleteWorkflow(taskId, workflowId)
        sendJson(response, 200, { ok: true, ...result })
        return
      }
      if (method !== 'GET') throw new HttpError(405, 'method not allowed')
      sendJson(response, 200, {
        ok: true,
        workflow: await service.getWorkflow(taskId, workflowId),
      })
      return
    }

    if (
      parts[5] === 'nodes' &&
      parts.length === 8 &&
      (parts[7] === 'run' || parts[7] === 'stop')
    ) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const nodeId = parts[6]!
      if (parts[7] === 'stop') {
        const stopped = service.stopNodeRun(taskId, workflowId, nodeId)
        sendJson(response, 200, { ok: true, stopped })
        return
      }
      const run = await service.runNode(taskId, workflowId, nodeId)
      sendJson(response, 200, { ok: true, run })
      return
    }

    if (parts[5] === 'duplicate' && parts.length === 6) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const name = optionalString(body, 'name')
      const workflow = await service.duplicateWorkflow(
        taskId,
        workflowId,
        name !== undefined ? { name } : {},
      )
      sendJson(response, 201, { ok: true, workflow })
      return
    }

    if (parts[5] === 'validate' && parts.length === 6) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request))
      const issues = await service.validateWorkflow(
        taskId,
        workflowId,
        requireCommands(body),
      )
      sendJson(response, 200, { ok: true, issues })
      return
    }

    if (parts[5] === 'apply' && parts.length === 6) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObject(await readJson(request))
      const originClientId = request.headers['x-datamarten-client']
      const origin =
        typeof originClientId === 'string' && originClientId.length > 0
          ? originClientId
          : undefined
      const result = await service.applyWorkflow(
        taskId,
        workflowId,
        requireRevision(body),
        requireCommands(body),
        origin !== undefined ? { originClientId: origin } : {},
      )
      sendJson(response, 200, { ok: true, ...result })
      return
    }

    if (parts[5] === 'run' && parts.length === 6) {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asObjectOrEmpty(await readJson(request))
      const variables = optionalObject(body, 'variables')
      const trigger = normalizeRunTrigger(body['trigger'])
      const run = await service.startRun(taskId, workflowId, {
        ...(variables !== undefined ? { variables } : {}),
        ...(trigger !== undefined ? { trigger } : {}),
      })
      sendJson(response, 201, { ok: true, run })
      return
    }

    if (parts[5] === 'runs' && parts.length === 6) {
      if (method !== 'GET') throw new HttpError(405, 'method not allowed')
      const runs = await service.listRuns({ taskId, workflowId })
      sendJson(response, 200, { ok: true, runs })
      return
    }

    throw new HttpError(404, 'not found')
  }

  if (parts[1] === 'ui-state' && parts.length === 2) {
    if (method === 'GET') {
      sendJson(response, 200, {
        ok: true,
        activePartitionId: await service.getActivePartitionId(),
      })
      return
    }
    if (method === 'PUT' || method === 'POST') {
      const body = asObjectOrEmpty(await readJson(request))
      const activePartitionId = await service.setActivePartitionId(
        requireString(body, 'activePartitionId'),
      )
      sendJson(response, 200, { ok: true, activePartitionId })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts[1] === 'settings' && parts[2] === 'task' && parts.length === 3) {
    if (method === 'GET') {
      const settings = await service.getGlobalTaskSettings()
      sendJson(response, 200, { ok: true, settings })
      return
    }
    if (method === 'PUT') {
      const body = asObjectOrEmpty(await readJson(request))
      const settings = await service.updateGlobalTaskSettings({
        ...(typeof body['browserOverrideEnabled'] === 'boolean'
          ? { browserOverrideEnabled: body['browserOverrideEnabled'] }
          : {}),
        ...(typeof body['showBrowserWindow'] === 'boolean'
          ? { showBrowserWindow: body['showBrowserWindow'] }
          : {}),
        ...(typeof body['isolatedBrowser'] === 'boolean'
          ? { isolatedBrowser: body['isolatedBrowser'] }
          : {}),
      })
      sendJson(response, 200, { ok: true, settings })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts[1] === 'runs' && parts.length === 3) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    const run = await service.getRun(parts[2]!)
    sendJson(response, 200, { ok: true, run })
    return
  }

  if (
    parts[1] === 'runs' &&
    parts.length === 4 &&
    parts[3] === 'sessions'
  ) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    const sessions = await service.getRunSessions(parts[2]!)
    sendJson(response, 200, { ok: true, sessions })
    return
  }

  if (
    parts[1] === 'runs' &&
    parts.length === 4 &&
    parts[3] === 'cancel'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const cancelled = await service.cancelRun(parts[2]!)
    sendJson(response, 200, { ok: true, cancelled })
    return
  }

  if (
    parts[1] === 'runs' &&
    parts.length === 4 &&
    parts[3] === 'pause'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const paused = await service.pauseRun(parts[2]!)
    sendJson(response, 200, { ok: true, paused })
    return
  }

  if (
    parts[1] === 'runs' &&
    parts.length === 4 &&
    parts[3] === 'resume'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asObjectOrEmpty(await readJson(request))
    const action = optionalResumeAction(body)
    const run = await service.resumeRun(parts[2]!, action)
    sendJson(response, 200, { ok: true, run })
    return
  }

  if (parts[1] === 'catalog' && parts.length === 2) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    const tags = url.searchParams.getAll('tag')
    const csv = url.searchParams.get('tags')
    if (csv != null) {
      tags.push(...csv.split(',').map((tag) => tag.trim()).filter(Boolean))
    }
    const capabilities = service.listCapabilities({
      ...(url.searchParams.get('text') != null
        ? { text: url.searchParams.get('text')! }
        : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(url.searchParams.get('category') != null
        ? { category: url.searchParams.get('category')! }
        : {}),
      ...(url.searchParams.get('subcategory') != null
        ? { subcategory: url.searchParams.get('subcategory')! }
        : {}),
      ...(url.searchParams.get('includeDeprecated') === 'true'
        ? { includeDeprecated: true }
        : {}),
      ...(url.searchParams.get('limit') != null
        ? { limit: Number(url.searchParams.get('limit')) }
        : {}),
    })
    sendJson(response, 200, { ok: true, capabilities })
    return
  }

  if (
    parts[1] === 'catalog' &&
    parts.length === 3 &&
    parts[2] === 'groups'
  ) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    sendJson(response, 200, {
      ok: true,
      groups: service.listCapabilityGroups(),
    })
    return
  }

  if (parts[1] === 'catalog' && parts.length === 3) {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    sendJson(response, 200, {
      ok: true,
      capability: service.getCapability(decodeURIComponent(parts[2]!)),
    })
    return
  }

  if (
    parts[1] === 'catalog' &&
    parts.length === 4 &&
    parts[3] === 'instances'
  ) {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asObjectOrEmpty(await readJson(request))
    const node = service.createNode(
      decodeURIComponent(parts[2]!),
      optionalString(body, 'id'),
    )
    sendJson(response, 201, { ok: true, node })
    return
  }

  throw new HttpError(404, 'not found')
}

const execFileAsync = promisify(execFile)

function openDirectoryInFileManager(directory: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const command =
      process.platform === 'win32'
        ? 'explorer.exe'
        : process.platform === 'darwin'
          ? 'open'
          : 'xdg-open'
    const child = spawn(command, [directory], {
      detached: true,
      stdio: 'ignore',
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

async function pickWindowsDirectory(
  initialPath: string,
): Promise<string | null> {
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$dialog.Description = '选择目录'",
    '$dialog.UseDescriptionForTitle = $true',
    '$dialog.ShowNewFolderButton = $true',
    '$initial = $env:DM_PICK_DIR',
    'if ($initial -and (Test-Path -LiteralPath $initial -PathType Container)) { $dialog.SelectedPath = $initial }',
    '$result = $dialog.ShowDialog()',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }',
  ].join('; ')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-WindowStyle', 'Normal', '-Command', script],
    {
      encoding: 'utf8',
      windowsHide: false,
      timeout: 300000,
      env: { ...process.env, DM_PICK_DIR: initialPath },
    },
  )
  const selected = String(stdout).replace(/^﻿/, '').trim()
  return selected.length > 0 ? selected : null
}

function normalizePickerExtensions(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value.slice(0, 50)) {
    if (typeof item !== 'string') continue
    const cleaned = item.trim().replace(/^\./, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
    if (cleaned.length > 0 && !result.includes(cleaned)) result.push(cleaned)
  }
  return result
}

async function pickWindowsFiles(
  initialPath: string,
  multiple: boolean,
  extensions: readonly string[] = [],
): Promise<string[]> {
  const filter =
    extensions.length > 0
      ? `支持的文件 (${extensions.map((item) => `*.${item}`).join(';')})|${extensions.map((item) => `*.${item}`).join(';')}|所有文件 (*.*)|*.*`
      : '所有文件 (*.*)|*.*'
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$dialog = New-Object System.Windows.Forms.OpenFileDialog',
    "$dialog.Title = '选择文件'",
    '$dialog.CheckFileExists = $true',
    `$dialog.Multiselect = ${multiple ? '$true' : '$false'}`,
    '$dialog.Filter = $env:DM_PICK_FILE_FILTER',
    '$initial = $env:DM_PICK_FILE_INITIAL',
    'if ($initial -and (Test-Path -LiteralPath $initial -PathType Leaf)) { $dialog.InitialDirectory = Split-Path -Parent $initial; $dialog.FileName = Split-Path -Leaf $initial }',
    'if ($initial -and (Test-Path -LiteralPath $initial -PathType Container)) { $dialog.InitialDirectory = $initial }',
    '$result = $dialog.ShowDialog()',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { $dialog.FileNames | ForEach-Object { [Console]::Out.WriteLine($_) } }',
  ].join('\n')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-WindowStyle', 'Normal', '-Command', script],
    {
      encoding: 'utf8',
      windowsHide: false,
      timeout: 300000,
      env: {
        ...process.env,
        DM_PICK_FILE_INITIAL: initialPath,
        DM_PICK_FILE_FILTER: filter,
      },
    },
  )
  return String(stdout)
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function sendError(response: ServerResponse, error: unknown): void {
  if (error instanceof EditConflictError) {
    sendJson(response, 409, {
      ok: false,
      error: {
        code: 'revision-conflict',
        message: error.message,
        currentRevision: error.currentRevision,
        expectedRevision: error.expectedRevision,
      },
    })
    return
  }

  if (error instanceof EditError) {
    sendJson(response, 400, {
      ok: false,
      error: {
        code: 'edit-rejected',
        message: error.message,
        issues: error.issues,
      },
    })
    return
  }

  if (error instanceof AuthoringConflictError) {
    sendJson(response, 409, {
      ok: false,
      error: {
        code: 'authoring-conflict',
        message: error.message,
        currentRevision: error.currentRevision,
        expectedRevision: error.expectedRevision,
      },
    })
    return
  }

  if (error instanceof PlanRepairError) {
    sendJson(response, 422, {
      ok: false,
      error: {
        code: 'plan-repair-failed',
        message: error.message,
        attempts: error.attempts,
      },
    })
    return
  }

  if (error instanceof PlanValidationError) {
    sendJson(response, 422, {
      ok: false,
      error: {
        code: 'invalid-plan',
        message: error.message,
        issues: error.issues,
      },
    })
    return
  }

  if (error instanceof WorkflowServiceError) {
    sendJson(response, statusForService(error.code), {
      ok: false,
      error: { code: error.code, message: error.message },
    })
    return
  }

  if (error instanceof HttpError) {
    sendJson(response, error.status, {
      ok: false,
      error: { code: error.code, message: error.message },
    })
    return
  }

  console.error(error)
  sendJson(response, 500, {
    ok: false,
    error: { code: 'internal', message: 'internal error' },
  })
}

function statusForService(code: string): number {
  switch (code) {
    case 'task-not-found':
    case 'workflow-not-found':
    case 'capability-not-found':
    case 'partition-not-found':
    case 'run-not-found':
      return 404
    case 'task-exists':
    case 'workflow-exists':
    case 'partition-exists':
    case 'run-exists':
    case 'run-not-paused':
    case 'workflow-running':
    case 'last-workflow':
      return 409
    case 'workflow-order-invalid':
      return 400
    case 'executors-not-configured':
    case 'tables-not-configured':
      return 503
    default:
      return 400
  }
}

function asObject(value: unknown): Record<string, unknown> {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'request body must be a JSON object')
  }
  return value as Record<string, unknown>
}

function tableFields(value: unknown): Array<{
  name: string
  valueType: string
  isPrimaryKey?: boolean
  description?: string
}> {
  if (!Array.isArray(value)) {
    throw new HttpError(400, '"fields" must be an array')
  }
  return value.map((item) => {
    const field = asObject(item)
    const name = requireString(field, 'name')
    return {
      name,
      valueType:
        typeof field['valueType'] === 'string'
          ? field['valueType']
          : 'string',
      ...(field['isPrimaryKey'] === true ? { isPrimaryKey: true } : {}),
      ...(typeof field['description'] === 'string'
        ? { description: field['description'] }
        : {}),
    }
  })
}

function asObjectOrEmpty(
  value: unknown,
): Record<string, unknown> {
  if (value === undefined) return {}
  return asObject(value)
}

function requireString(
  body: Record<string, unknown>,
  key: string,
): string {
  const value = body[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new HttpError(400, `"${key}" must be a non-empty string`)
  }
  return value
}

function optionalString(
  body: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new HttpError(400, `"${key}" must be a string`)
  }
  return value
}

function requireStringArray(
  body: Record<string, unknown>,
  key: string,
): string[] {
  const value = body[key]
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== 'string')
  ) {
    throw new HttpError(400, `"${key}" must be an array of strings`)
  }
  return value
}

function parseFileAccess(
  body: Record<string, unknown>,
): AuthoringChatFileAccess {
  const mode = body['mode']
  if (mode === 'full') return { mode: 'full' }
  if (mode === 'read' || mode === 'all' || mode === 'off') {
    return { mode: 'read' }
  }
  throw new HttpError(
    400,
    '"mode" must be one of read, full',
  )
}

function optionalResumeAction(
  body: Record<string, unknown>,
): NodeResumeAction | undefined {
  const value = body['action']
  if (value === undefined) return undefined
  if (
    value === 'rerunCurrent' ||
    value === 'runNext' ||
    value === 'jumpToNode'
  ) {
    return value
  }
  throw new HttpError(
    400,
    '"action" must be one of rerunCurrent, runNext, jumpToNode',
  )
}

function optionalObject(
  body: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, `"${key}" must be a JSON object`)
  }
  return value as Record<string, unknown>
}

function requireCommands(body: Record<string, unknown>): unknown[] {
  const value = body['commands']
  if (!Array.isArray(value)) {
    throw new HttpError(400, '"commands" must be an array')
  }
  return value
}

function optionalInteger(
  body: Record<string, unknown>,
  key: string,
): Record<string, number> {
  const value = body[key]
  if (value === undefined) return {}
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new HttpError(400, `"${key}" must be a positive integer`)
  }
  return { [key]: value }
}

function requireRevision(body: Record<string, unknown>): number {
  const value = body['expectedRevision']
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    throw new HttpError(
      400,
      '"expectedRevision" must be a non-negative integer',
    )
  }
  return value
}
