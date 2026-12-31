/**
 * Standalone OpenAI-compatible LLM runtime and planner AgentRuntime.
 *
 * Used by the independent DataMarten desktop shell when Harness is absent.
 * Configuration is read from environment variables and an optional
 * `<dataDir>/llm.json` file.
 */

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  AgentRunRequest,
  AgentRunResult,
  AgentRuntime,
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmRuntime,
} from '@datamarten/contracts'
import type { ModelCatalog, ModelOption } from './model_catalog.ts'

export interface StandaloneLlmConfig {
  provider: string
  baseUrl: string
  apiKey: string
  model: string
  name?: string
}

interface StandaloneLlmConfigFile {
  provider?: unknown
  baseUrl?: unknown
  apiKey?: unknown
  model?: unknown
  name?: unknown
}

function textValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined
}

function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.hostname === '127.0.0.1' ||
      url.hostname === 'localhost' ||
      url.hostname === '::1'
    )
  } catch {
    return false
  }
}

/**
 * Load standalone LLM configuration. Environment variables override the
 * optional `llm.json` file in the DataMarten data directory.
 */
export async function loadStandaloneLlmConfig(
  dataDir: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<StandaloneLlmConfig> {
  let file: StandaloneLlmConfigFile = {}
  try {
    const raw = await readFile(join(dataDir, 'llm.json'), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      file = parsed as StandaloneLlmConfigFile
    }
  } catch {
    // Missing or invalid llm.json falls back to environment/defaults.
  }
  const baseUrl =
    textValue(environment['DATAMARTEN_LLM_BASE_URL']) ??
    textValue(environment['OPENAI_BASE_URL']) ??
    textValue(environment['DEEPSEEK_BASE_URL']) ??
    textValue(file.baseUrl) ??
    'https://api.deepseek.com/v1'
  let host = ''
  try {
    host = new URL(baseUrl).hostname.toLowerCase()
  } catch {
    host = ''
  }
  const providerApiKey = host.includes('deepseek')
    ? textValue(environment['DEEPSEEK_API_KEY'])
    : host.includes('openai')
      ? textValue(environment['OPENAI_API_KEY'])
      : textValue(environment['DEEPSEEK_API_KEY']) ??
        textValue(environment['OPENAI_API_KEY'])
  const apiKey =
    textValue(environment['DATAMARTEN_LLM_API_KEY']) ??
    providerApiKey ??
    textValue(file.apiKey) ??
    ''
  const model =
    textValue(environment['DATAMARTEN_LLM_MODEL']) ??
    textValue(environment['OPENAI_MODEL']) ??
    textValue(environment['DEEPSEEK_MODEL']) ??
    textValue(file.model) ??
    'deepseek-chat'
  const provider =
    textValue(environment['DATAMARTEN_LLM_PROVIDER']) ??
    textValue(file.provider) ??
    'standalone'
  const name = textValue(environment['DATAMARTEN_LLM_NAME']) ?? textValue(file.name)
  return {
    provider,
    baseUrl,
    apiKey,
    model,
    ...(name !== undefined ? { name } : {}),
  }
}

/** List the configured standalone model for editor selectors. */
export class StandaloneModelCatalog implements ModelCatalog {
  constructor(private readonly config: StandaloneLlmConfig) {}

  async list(): Promise<ModelOption[]> {
    return [
      {
        provider: this.config.provider,
        id: this.config.model,
        name: this.config.name ?? this.config.model,
        description: `独立桌面版模型（${this.config.baseUrl}）`,
      },
    ]
  }
}

function parseStructured(
  text: string,
  requested: boolean,
): { structured?: unknown; error?: string } {
  if (!requested) return {}
  const candidate = text.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/u.exec(candidate)
  try {
    return {
      structured: JSON.parse(fenced?.[1]?.trim() ?? candidate),
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/** Minimal OpenAI-compatible /chat/completions runtime. */
export class StandaloneLlmRuntime implements LlmRuntime, AgentRuntime {
  constructor(private readonly config: StandaloneLlmConfig) {}

  async complete(
    request: LlmCompletionRequest,
  ): Promise<LlmCompletionResult> {
    if (request.prompt.trim().length === 0) {
      throw new Error('llm completion requires a non-empty prompt')
    }
    const apiKey = this.config.apiKey.trim()
    if (apiKey === '' && !isLoopbackUrl(this.config.baseUrl)) {
      throw new Error(
        '未配置 AI 模型 API Key。请设置环境变量 DEEPSEEK_API_KEY / OPENAI_API_KEY / DATAMARTEN_LLM_API_KEY，或在数据目录创建 llm.json 配置。',
      )
    }
    const model = request.model?.trim() || this.config.model
    const url = `${this.config.baseUrl.replace(/\/+$/u, '')}/chat/completions`
    const messages: Array<{ role: 'system' | 'user'; content: string }> = []
    if (request.system !== undefined && request.system.trim().length > 0) {
      messages.push({ role: 'system', content: request.system })
    }
    const prompt =
      request.outputSchema === undefined
        ? request.prompt
        : `${request.prompt}\n\nRespond only with one JSON value matching this JSON Schema:\n${JSON.stringify(request.outputSchema)}`
    messages.push({ role: 'user', content: prompt })
    const controller = new AbortController()
    const timeoutMs = request.timeoutMs ?? 120_000
    const timeout = setTimeout(() => controller.abort(), Math.max(1, timeoutMs))
    const onAbort = (): void => controller.abort()
    request.signal?.addEventListener('abort', onAbort, { once: true })
    if (request.signal?.aborted === true) controller.abort()
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(apiKey !== '' ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          ...(request.temperature !== undefined
            ? { temperature: request.temperature }
            : {}),
          ...(request.maxTokens !== undefined
            ? { max_tokens: request.maxTokens }
            : {}),
        }),
        signal: controller.signal,
      })
    } catch (error) {
      controller.abort()
      throw error instanceof Error && error.name === 'AbortError'
        ? new Error('AI 模型请求超时')
        : error
    } finally {
      clearTimeout(timeout)
      request.signal?.removeEventListener('abort', onAbort)
    }
    const rawText = await response.text()
    if (!response.ok) {
      let detail = rawText.trim()
      try {
        const parsed = JSON.parse(rawText) as {
          error?: { message?: string } | string
          message?: string
        }
        if (typeof parsed.error === 'string') detail = parsed.error
        else if (parsed.error?.message != null) detail = parsed.error.message
        else if (typeof parsed.message === 'string') detail = parsed.message
      } catch {
        // Keep the raw response text.
      }
      if (detail.length > 600) detail = `${detail.slice(0, 600)}…`
      throw new Error(
        `AI 模型请求失败（HTTP ${response.status}）${detail.length > 0 ? `：${detail}` : ''}`,
      )
    }
    let data: {
      model?: string
      choices?: Array<{
        finish_reason?: string
        message?: { content?: unknown }
      }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    try {
      data = JSON.parse(rawText) as typeof data
    } catch {
      throw new Error('AI 模型返回了无法解析的响应')
    }
    if (data.choices?.[0]?.finish_reason === 'length') {
      throw new Error(
        'AI 模型输出达到最大 Token 限制，结果被截断；请增大最大输出 Token、缩小输入内容或关闭思考',
      )
    }
    const content = data.choices?.[0]?.message?.content
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .map((part) =>
                part != null &&
                typeof part === 'object' &&
                'text' in part &&
                typeof (part as { text?: unknown }).text === 'string'
                  ? (part as { text: string }).text
                  : '',
              )
              .join('')
          : ''
    if (text.trim().length === 0) {
      throw new Error('AI 模型返回了空响应')
    }
    const parsed = parseStructured(text, request.outputSchema !== undefined)
    const usage =
      data.usage == null
        ? undefined
        : {
            ...(typeof data.usage.prompt_tokens === 'number'
              ? { inputTokens: data.usage.prompt_tokens }
              : {}),
            ...(typeof data.usage.completion_tokens === 'number'
              ? { outputTokens: data.usage.completion_tokens }
              : {}),
          }
    return {
      text,
      model: typeof data.model === 'string' ? data.model : model,
      ...(parsed.structured !== undefined
        ? { structured: parsed.structured }
        : {}),
      ...(parsed.error !== undefined ? { structuredError: parsed.error } : {}),
      ...(usage !== undefined && Object.keys(usage).length > 0 ? { usage } : {}),
    }
  }

  async run(request: AgentRunRequest): Promise<AgentRunResult> {
    const result = await this.complete({
      prompt: request.prompt,
      ...(request.provider !== undefined ? { provider: request.provider } : {}),
      ...(request.model !== undefined ? { model: request.model } : {}),
      ...(request.outputSchema !== undefined
        ? { outputSchema: request.outputSchema }
        : {}),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
      ...(request.timeoutMs !== undefined
        ? { timeoutMs: request.timeoutMs }
        : {}),
    })
    return {
      text: result.text,
      ...(result.structured !== undefined
        ? { structured: result.structured }
        : {}),
      ...(result.structuredError !== undefined
        ? { structuredError: result.structuredError }
        : {}),
      ...(result.model !== undefined ? { model: result.model } : {}),
      ...(result.usage !== undefined ? { usage: result.usage } : {}),
    }
  }
}

/** Default config directory helper for standalone callers. */
export function defaultStandaloneDataDir(): string {
  return join(homedir(), '.datamarten', 'tasks')
}
