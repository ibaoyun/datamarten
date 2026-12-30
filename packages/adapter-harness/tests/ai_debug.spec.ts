import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AiDebugRecorder, redactDebugValue } from '../src/ai_debug.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe('AiDebugRecorder', () => {
  it('stays disabled unless explicitly enabled', () => {
    expect(new AiDebugRecorder('/tmp/none', {}).enabled).toBe(false)
    expect(new AiDebugRecorder('/tmp/none', { DATAMARTEN_AI_DEBUG: '0' }).enabled)
      .toBe(false)
    expect(new AiDebugRecorder('/tmp/none', { DATAMARTEN_AI_DEBUG: '1' }).enabled)
      .toBe(true)
  })

  it('writes full prompts locally and redacts secrets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-ai-debug-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const recorder = new AiDebugRecorder(root, { DATAMARTEN_AI_DEBUG: '1' })
    const prompt = 'x'.repeat(10_000) + ' sk-1234567890abcdefghijklmnop'
    recorder.record({
      kind: 'planner_call',
      prompt,
      headers: { authorization: 'Bearer token-value' },
    })
    await recorder.flush()
    const text = await readFile(join(root, 'debug', 'ai-inputs.jsonl'), 'utf8')
    const record = JSON.parse(text.trim()) as {
      prompt: string
      headers: { authorization: string }
    }
    expect(record.prompt.length).toBeGreaterThan(9_000)
    expect(record.prompt).not.toContain('sk-1234567890')
    expect(record.headers.authorization).toBe('[redacted]')
    expect(redactDebugValue('X-API-Key: secret-value')).toContain('[REDACTED]')
  })
})
