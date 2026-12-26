import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  DATAMARTEN_BRIDGE_REQUEST,
  DATAMARTEN_BRIDGE_RESPONSE,
  handleDataMartenHostRequest,
} from './host_bridge.ts'

/**
 * Resolve the editor URL from explicit settings or the loopback bootstrap.
 *
 * `datamartenEditor` names the Flutter Web build; `datamartenApi` and
 * `datamartenToken` override the bootstrap values. Without either source the
 * panel stays blank rather than falling back to a fixed development token.
 */
function setting(
  key: string,
  paramName: string,
): string | undefined {
  if (typeof window === 'undefined') return undefined
  const params = new URLSearchParams(window.location.search)
  const fromUrl = params.get(paramName)
  if (fromUrl != null && fromUrl !== '') return fromUrl
  try {
    const stored = window.localStorage.getItem(key)
    return stored != null && stored !== '' ? stored : undefined
  } catch {
    return undefined
  }
}

const DEFAULT_BOOTSTRAP = 'http://127.0.0.1:8767/bootstrap'

function buildEditorUrl(
  base: string,
  api?: string,
  token?: string,
): string {
  const url = new URL(base, window.location.href)
  if (api != null) url.searchParams.set('api', api)
  if (token != null) url.searchParams.set('token', token)
  return url.toString()
}

async function devServerReachable(url: string | undefined): Promise<boolean> {
  if (url == null || url === '') return false
  try {
    await fetch(url, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(1000),
    })
    return true
  } catch {
    return false
  }
}

interface BootstrapData {
  editorUrl?: string
  devEditorUrl?: string
  apiUrl?: string
  token?: string
}

async function fetchBootstrap(): Promise<BootstrapData | undefined> {
  const bootstrapUrl =
    setting('datamarten.bootstrap', 'datamartenBootstrap') ??
    DEFAULT_BOOTSTRAP
  try {
    const response = await fetch(bootstrapUrl, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return undefined
    return (await response.json()) as BootstrapData
  } catch {
    return undefined
  }
}

export async function resolveEditorUrl(): Promise<string> {
  if (typeof window === 'undefined') return 'about:blank'
  const explicitBase =
    setting('datamarten.editor', 'datamartenEditor') ??
    setting('datamarten.editor', 'datamartenUrl')
  const explicitApi = setting('datamarten.api', 'datamartenApi')
  const explicitToken = setting('datamarten.token', 'datamartenToken')
  if (
    explicitBase != null &&
    explicitApi != null &&
    explicitToken != null
  ) {
    return buildEditorUrl(explicitBase, explicitApi, explicitToken)
  }

  const data = await fetchBootstrap()
  if (data == null) return 'about:blank'
  const base =
    explicitBase ??
    (await devServerReachable(data.devEditorUrl)
      ? data.devEditorUrl
      : data.editorUrl)
  if (base == null) return 'about:blank'
  return buildEditorUrl(
    base,
    explicitApi ?? data.apiUrl,
    explicitToken ?? data.token,
  )
}

async function resolveDevEditorUrl(): Promise<string | undefined> {
  const data = await fetchBootstrap()
  if (data?.devEditorUrl == null || data.apiUrl == null || data.token == null) {
    return undefined
  }
  if (!(await devServerReachable(data.devEditorUrl))) return undefined
  return buildEditorUrl(data.devEditorUrl, data.apiUrl, data.token)
}

/** Sidebar icon for the DataMarten entry. */
export function DataMartenIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return (
    <svg
      width={size ?? 16}
      height={size ?? 16}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.5 13V3l5.5 6.5L13.5 3v10"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Main panel: the DataMarten Flutter Web editor. */
export function DataMartenPanel(): ReactNode {
  const [src, setSrc] = useState('about:blank')
  const iframeRef = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    let cancelled = false
    let devTimer: ReturnType<typeof setInterval> | undefined
    void resolveEditorUrl().then((url) => {
      if (cancelled) return
      setSrc(url)
      if (url === 'about:blank') return
      devTimer = setInterval(() => {
        void resolveDevEditorUrl().then((devUrl) => {
          if (cancelled || devUrl == null) return
          if (devTimer !== undefined) clearInterval(devTimer)
          setSrc((current) => (current === devUrl ? current : devUrl))
        })
      }, 2000)
    })
    return () => {
      cancelled = true
      if (devTimer !== undefined) clearInterval(devTimer)
    }
  }, [])
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const iframe = iframeRef.current
      if (iframe === null || event.source !== iframe.contentWindow) return
      if (iframe.src === '' || iframe.src === 'about:blank') return
      let iframeOrigin: string
      try {
        iframeOrigin = new URL(iframe.src, window.location.href).origin
      } catch {
        return
      }
      if (iframeOrigin === 'null' || event.origin !== iframeOrigin) return
      const data = event.data as
        | { type?: unknown; id?: unknown; method?: unknown; params?: unknown }
        | null
      if (
        data === null ||
        typeof data !== 'object' ||
        data.type !== DATAMARTEN_BRIDGE_REQUEST ||
        typeof data.id !== 'string'
      ) {
        return
      }
      const target = event.source as Window
      const id = data.id
      void handleDataMartenHostRequest(data.method, data.params).then(
        (response) => {
          target.postMessage(
            { type: DATAMARTEN_BRIDGE_RESPONSE, id, ...response },
            event.origin,
          )
        },
      )
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
    }
  }, [])
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex' }}>
      <iframe
        ref={iframeRef}
        title="DataMarten"
        src={src}
        allow="clipboard-read; clipboard-write"
        style={{ border: 0, width: '100%', height: '100%' }}
      />
    </div>
  )
}
