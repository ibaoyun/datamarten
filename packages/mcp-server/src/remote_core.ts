import type { AuthoringService } from '@datamarten/planner'
import type { WorkflowService } from '@datamarten/service'
import {
  CoreEndpointStore,
  type CoreEndpointInfo,
} from '@datamarten/storage'

/** HTTP client for the single DataMarten service core. */
export class RemoteCoreClient {
  constructor(private readonly endpoint: CoreEndpointInfo) {}

  async invoke<T>(
    target: 'service' | 'authoring',
    method: string,
    args: unknown[],
  ): Promise<T> {
    const url = new URL('/v1/core/invoke', this.endpoint.url)
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.endpoint.token}`,
      },
      body: JSON.stringify({ target, method, args }),
    })
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean
      result?: T
      error?: { code?: string; message?: string }
    }
    if (!response.ok || data.ok === false) {
      const message =
        data.error?.message ??
        `DataMarten core call "${method}" failed (${response.status})`
      const error = new Error(message) as Error & { code?: string }
      if (data.error?.code !== undefined) error.code = data.error.code
      throw error
    }
    return data.result as T
  }

  serviceProxy(): WorkflowService {
    return new Proxy({} as WorkflowService, {
      get: (_target, property) => {
        if (typeof property !== 'string') return undefined
        return (...args: unknown[]) => this.invoke('service', property, args)
      },
    })
  }

  authoringProxy(): AuthoringService {
    return new Proxy({} as AuthoringService, {
      get: (_target, property) => {
        if (typeof property !== 'string') return undefined
        return (...args: unknown[]) => this.invoke('authoring', property, args)
      },
    })
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export interface RemoteCoreBackend {
  service: WorkflowService
  authoringService?: AuthoringService
  endpoint: CoreEndpointInfo
}

/**
 * Connect to the running singleton core advertised under `dataDir`.
 *
 * Returns undefined when no live core is available, allowing the MCP client
 * to fall back to a standalone local core (for example in tests or headless
 * command-line use).
 */
export async function connectToCore(
  dataDir: string,
): Promise<RemoteCoreBackend | undefined> {
  const store = new CoreEndpointStore(dataDir)
  const endpoint = await store.read()
  if (endpoint === undefined) return undefined
  if (!processAlive(endpoint.pid)) {
    await store.deleteIf((current) => current.startedAt === endpoint.startedAt)
    return undefined
  }
  try {
    const response = await fetch(new URL('/v1/hello', endpoint.url), {
      method: 'GET',
      headers: { authorization: `Bearer ${endpoint.token}` },
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return undefined
  } catch {
    return undefined
  }
  const client = new RemoteCoreClient(endpoint)
  const authoringService =
    endpoint.authoring === false ? undefined : client.authoringProxy()
  return {
    service: client.serviceProxy(),
    ...(authoringService !== undefined ? { authoringService } : {}),
    endpoint,
  }
}
