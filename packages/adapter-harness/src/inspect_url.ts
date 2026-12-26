/** Best-effort field discovery for a target URL (JSON API or HTML table). */

export interface InspectedField {
  name: string
  valueType: string
  description?: string
}

export interface UrlFieldInspection {
  url: string
  status: number
  contentType: string
  kind: 'json' | 'html' | 'text'
  title?: string
  fields: InspectedField[]
  samples: unknown[]
  hint?: string
}

export async function inspectUrlFields(
  rawUrl: string,
  headers: Record<string, string> = {},
  timeoutMs = 15_000,
  signal?: AbortSignal,
): Promise<UrlFieldInspection> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error(`invalid URL "${rawUrl}"`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('only http/https URLs are supported')
  }
  const controller = new AbortController()
  const aborted = (): void => controller.abort()
  if (signal?.aborted === true) controller.abort()
  else signal?.addEventListener('abort', aborted, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      redirect: 'follow',
    })
    const contentType = response.headers.get('content-type') ?? ''
    const lower = contentType.toLowerCase()
    const text = (await response.text()).slice(0, 2_000_000)
    if (
      lower.includes('application/json') ||
      text.trimStart().startsWith('{') ||
      text.trimStart().startsWith('[')
    ) {
      return inspectJson(url.toString(), response.status, contentType, text)
    }
    if (lower.includes('text/html') || text.includes('<html')) {
      return inspectHtml(url.toString(), response.status, contentType, text)
    }
    return {
      url: url.toString(),
      status: response.status,
      contentType,
      kind: 'text',
      fields: [],
      samples: [text.slice(0, 500)],
      hint: '响应不是 JSON 或 HTML，无法推断字段。',
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', aborted)
  }
}

function inspectJson(
  url: string,
  status: number,
  contentType: string,
  text: string,
): UrlFieldInspection {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      url,
      status,
      contentType,
      kind: 'text',
      fields: [],
      samples: [text.slice(0, 500)],
      hint: '响应声明为 JSON 但无法解析。',
    }
  }
  const sample = firstRecord(parsed)
  if (sample == null) {
    return {
      url,
      status,
      contentType,
      kind: 'json',
      fields: [],
      samples: [parsed],
      hint: 'JSON 中没有对象数组，无法推断记录字段。',
    }
  }
  return {
    url,
    status,
    contentType,
    kind: 'json',
    fields: Object.entries(sample).map(([name, value]) => ({
      name,
      valueType: inferValueType(value),
      description: '来自 JSON 响应',
    })),
    samples: [sample],
  }
}

function firstRecord(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    return value.find(
      (item): item is Record<string, unknown> =>
        item != null && typeof item === 'object' && !Array.isArray(item),
    )
  }
  if (value == null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  for (const child of Object.values(record)) {
    if (Array.isArray(child)) {
      const found = firstRecord(child)
      if (found != null) return found
    }
  }
  return record
}

function inspectHtml(
  url: string,
  status: number,
  contentType: string,
  text: string,
): UrlFieldInspection {
  const title = stripTags(
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] ?? '',
  ).trim()
  const headers = [...text.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)]
    .map((match) => stripTags(match[1] ?? '').trim())
    .filter((name) => name.length > 0)
  const firstRow = /<tr[^>]*>([\s\S]*?)<\/tr>/i.exec(text)?.[1] ?? ''
  const cells = [...firstRow.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
    (match) => stripTags(match[1] ?? '').trim(),
  )
  const names = unique(headers.length > 0 ? headers : cells)
  return {
    url,
    status,
    contentType,
    kind: 'html',
    ...(title.length > 0 ? { title } : {}),
    fields: names.map((name, index) => ({
      name: name.length > 0 ? name : `field_${index + 1}`,
      valueType: 'string',
      description: '来自页面表头',
    })),
    samples: cells.slice(0, 20),
    ...(names.length === 0
      ? {
          hint:
            '没有找到静态表格表头。页面可能是动态渲染，请提供接口 URL，或用 Playwright 打开后抓取接口。',
        }
      : {}),
  }
}

function inferValueType(value: unknown): string {
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  if (Array.isArray(value)) return 'array'
  if (value != null && typeof value === 'object') return 'object'
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}[T ]/.test(value)) return 'datetime'
    return 'string'
  }
  return 'string'
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
}

function unique(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}
