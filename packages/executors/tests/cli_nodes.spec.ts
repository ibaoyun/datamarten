import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  CurlRunExecutor,
  MarkitdownConvertExecutor,
  type CliRunner,
} from '../src/index.ts'
import { runCliProcess } from '../src/cli_process.ts'

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'node', typeKey: 'test', version: 1 },
    runContext: {
      runId: 'run',
      taskId: 'task',
      workflowId: 'workflow',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('curl.run executor', () => {
  it('builds curl args and returns captured output', async () => {
    const calls: Array<{ binary: string; args: readonly string[]; stdin?: string }> = []
    const runner: CliRunner = async (binary, args, options) => {
      calls.push({
        binary,
        args,
        ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
      })
      return { stdout: 'ok', stderr: '', exitCode: 0 }
    }
    const result = (await new CurlRunExecutor({ runner }).execute(
      context({
        url: 'https://example.com',
        method: 'post',
        headers: { 'X-Test': '1' },
        body: '{"a":1}',
        outputFile: 'out.bin',
        timeoutMs: 5000,
      }),
    )) as Record<string, unknown>

    expect(calls[0]!.binary).toBe('curl')
    expect(calls[0]!.args).toEqual(
      expect.arrayContaining([
        '-sS',
        '-L',
        '-X',
        'POST',
        '-H',
        'X-Test: 1',
        '--data-binary',
        '@-',
        '-o',
        'out.bin',
        'https://example.com',
      ]),
    )
    expect(calls[0]!.stdin).toBe('{"a":1}')
    expect(result).toMatchObject({
      ok: true,
      exitCode: 0,
      outputFile: 'out.bin',
    })
  })

  it('supports cookie, basic auth and unlimited timeout', async () => {
    const calls: Array<{ args: readonly string[] }> = []
    const runner: CliRunner = async (_binary, args) => {
      calls.push({ args })
      return { stdout: '', stderr: '', exitCode: 0 }
    }
    await new CurlRunExecutor({ runner }).execute(
      context({
        url: 'https://example.com',
        cookie: 'a=1; b=2',
        username: 'user',
        password: 'pass',
        timeoutMs: 0,
      }),
    )
    expect(calls[0]!.args).toEqual(
      expect.arrayContaining(['-b', 'a=1; b=2', '-u', 'user:pass']),
    )
    expect(calls[0]!.args).not.toContain('--max-time')
  })
})

describe('markitdown.convert executor', () => {
  it('returns markdown from stdout when no output file is set', async () => {
    let capturedEnv: NodeJS.ProcessEnv | undefined
    const runner: CliRunner = async (_binary, _args, options) => {
      capturedEnv = options.env
      return {
        stdout: '# 中文标题',
        stderr: '',
        exitCode: 0,
      }
    }
    const result = (await new MarkitdownConvertExecutor({ runner }).execute(
      context({ inputFile: 'doc.pdf' }),
    )) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      markdown: '# 中文标题',
    })
    expect(capturedEnv).toMatchObject({
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
    })
  })

  it('returns the output file and reports command failures', async () => {
    const runner: CliRunner = async () => ({
      stdout: '',
      stderr: 'missing',
      exitCode: 2,
    })
    const result = (await new MarkitdownConvertExecutor({ runner }).execute(
      context({ inputFile: 'doc.pdf', outputFile: 'doc.md' }),
    )) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: false,
      exitCode: 2,
      outputFile: 'doc.md',
      stderr: 'missing',
    })
  })
})

describe('CLI process output decoding', () => {
  it('decodes UTF-8 split across chunks without replacing characters', async () => {
    const script =
      "const bytes = Buffer.from('中文公告', 'utf8');" +
      'process.stdout.write(bytes.subarray(0, 2));' +
      'setTimeout(() => process.stdout.write(bytes.subarray(2)), 10);'
    const result = await runCliProcess(process.execPath, ['-e', script], {
      timeoutMs: 5000,
    })
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toBe('中文公告')
  })

  it('passes an explicit environment to the child process', async () => {
    const result = await runCliProcess(
      process.execPath,
      ['-e', 'process.stdout.write(process.env.PYTHONIOENCODING ?? "")'],
      {
        timeoutMs: 5000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      },
    )
    expect(result.stdout).toBe('utf-8')
  })
})
