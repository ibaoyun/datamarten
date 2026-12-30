/**
 * Natural keys for feature-library entries.
 *
 * A feature is identified by a stable text key derived from its target:
 * - `page:<normalized-url>` for one concrete page
 * - `site:<host>|<path-template>|<role>` for a reusable site page profile
 * - `site:<host>` or `site:<host>|<path-template>` for site-wide hints
 */

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'spm',
])

/** Error raised for invalid feature-library input. */
export class FeatureLibraryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FeatureLibraryError'
  }
}

/** Normalize a URL for stable feature-key matching. */
export function normalizeFeatureUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new FeatureLibraryError(`invalid URL: ${raw}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FeatureLibraryError(`unsupported URL protocol: ${url.protocol}`)
  }
  url.hash = ''
  url.hostname = url.hostname.toLowerCase().replace(/^www\./u, '')
  if (
    (url.protocol === 'https:' && url.port === '443') ||
    (url.protocol === 'http:' && url.port === '80')
  ) {
    url.port = ''
  }
  const search = new URLSearchParams()
  const entries = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.has(key.toLowerCase()))
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => {
      const keyOrder = leftKey.localeCompare(rightKey)
      return keyOrder !== 0 ? keyOrder : leftValue.localeCompare(rightValue)
    })
  for (const [key, value] of entries) search.append(key, value)
  const query = search.toString()
  url.search = query.length > 0 ? `?${query}` : ''
  const path = url.pathname.replace(/\/+$/u, '')
  url.pathname = path.length > 0 ? path : '/'
  return url.toString()
}

/** Host used for site-level feature keys (`www.` removed). */
export function featureSiteHost(raw: string): string {
  const normalized = new URL(normalizeFeatureUrl(raw))
  return normalized.hostname
}

/** Replace id-like path segments with `:id` for reusable path templates. */
export function featurePathTemplate(raw: string): string {
  const normalized = new URL(normalizeFeatureUrl(raw))
  const segments = normalized.pathname.split('/').map((segment) => {
    if (segment.length === 0) return segment
    if (
      /^\d+$/u.test(segment) ||
      /^[0-9a-f]{8}-[0-9a-f-]{27,}$/iu.test(segment) ||
      /^[0-9a-f]{16,}$/iu.test(segment)
    ) {
      return ':id'
    }
    return segment
  })
  const template = segments.join('/')
  return template.length > 0 ? template : '/'
}

/** Exact-page feature key. */
export function pageFeatureKey(rawUrl: string): string {
  return `page:${normalizeFeatureUrl(rawUrl)}`
}

/** Reusable site page-profile key. */
export function sitePageFeatureKey(
  rawUrl: string,
  pageRole?: string,
): string {
  const normalized = new URL(normalizeFeatureUrl(rawUrl))
  const host = normalized.hostname
  const template = featurePathTemplate(rawUrl)
  const role = pageRole?.trim()
  return role !== undefined && role.length > 0
    ? `site:${host}|${template}|${role}`
    : `site:${host}|${template}`
}

/**
 * Keys/prefixes to look up before a page role is confirmed.
 * Store lookup should use exact match for `page:` keys and prefix match for
 * site keys so both role-specific and generic entries are returned.
 */
export function featureLookupCandidates(
  rawUrl: string,
  pageRole?: string,
): { exact: string[]; prefixes: string[] } {
  const normalized = new URL(normalizeFeatureUrl(rawUrl))
  const host = normalized.hostname
  const template = featurePathTemplate(rawUrl)
  const exact = [
    pageFeatureKey(rawUrl),
    `site:${host}`,
    `site:${host}|${template}`,
  ]
  const role = pageRole?.trim()
  if (role !== undefined && role.length > 0) {
    exact.push(`site:${host}|${template}|${role}`)
  }
  const prefixes = [`site:${host}|${template}|`]
  return { exact, prefixes }
}
