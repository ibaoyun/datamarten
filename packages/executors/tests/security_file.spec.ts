import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  Base64Executor,
  FilesExecutor,
  FilePathExecutor,
  FileReadWriteExecutor,
  FolderCreateExecutor,
  GbkExecutor,
  HtmlCleanExecutor,
  JwtExecutor,
  PathExistsExecutor,
  SignatureExecutor,
  UrlEncodeExecutor,
  UrlParseExecutor,
} from '../src/index.ts'

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'n', typeKey: 'test', version: 1 },
    runContext: {
      runId: 'r',
      taskId: 't',
      workflowId: 'w',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('security and file nodes', () => {
  it('signs and verifies JWTs', async () => {
    const jwt = new JwtExecutor()
    const signed = (await jwt.execute(
      context({ secret: 's', payload: { sub: 'u1' } }),
    )) as { token: string }
    const verified = await jwt.execute(
      context({ operation: 'verify', secret: 's', token: signed.token }),
    )
    expect(verified).toMatchObject({ valid: true, payload: { sub: 'u1' } })
    const rejected = await jwt.execute(
      context({ operation: 'verify', secret: 'x', token: signed.token }),
    )
    expect(rejected).toMatchObject({ valid: false })
  })

  it('encodes, parses URLs and cleans HTML', async () => {
    const encoded = (await new Base64Executor().execute(
      context({ value: 'hello' }),
    )) as { value: string }
    expect(encoded.value).toBe('aGVsbG8=')
    const decodedBase64 = (await new Base64Executor().execute(
      context({ operation: 'decode', value: 'aGVsbG8=' }),
    )) as { value: string }
    expect(decodedBase64.value).toBe('hello')
    const urlEncoded = (await new UrlEncodeExecutor().execute(
      context({ operation: 'encode', value: 'a b&c' }),
    )) as { value: string }
    expect(urlEncoded.value).toBe('a%20b%26c')
    const gbkEncoded = (await new GbkExecutor().execute(
      context({ operation: 'encode', value: '中文' }),
    )) as { value: number[] }
    expect(gbkEncoded.value).toEqual([214, 208, 206, 196])
    const gbkDecoded = (await new GbkExecutor().execute(
      context({ operation: 'decode', value: [214, 208, 206, 196] }),
    )) as { value: string }
    expect(gbkDecoded.value).toBe('中文')
    const signature = (await new SignatureExecutor().execute(
      context({ algorithm: 'sha256', secret: 'secret', payload: 'hello' }),
    )) as { signature: string; algorithm: string }
    expect(signature.algorithm).toBe('sha256')
    expect(signature.signature).toMatch(/^[0-9a-f]{64}$/)
    const parsed = (await new UrlParseExecutor().execute(
      context({ value: 'https://example.com/a?x=1#h' }),
    )) as { host: string; query: Record<string, string> }
    expect(parsed.host).toBe('example.com')
    expect(parsed.query.x).toBe('1')
    const defaultPreserveTags =
      'div,table,thead,tbody,tr,td,th,ul,ol,li,a,img'
    const cleaned = (await new HtmlCleanExecutor().execute(
      context({
        html: '<style>x</style><p>Hello &amp; world</p>',
        preserveTags: defaultPreserveTags,
      }),
    )) as { text: string }
    expect(cleaned.text).toBe('Hello &amp; world')
    const textOnly = (await new HtmlCleanExecutor().execute(
      context({
        html: '<style>x</style><p>Hello &amp; world</p>',
        textOnly: true,
      }),
    )) as { text: string }
    expect(textOnly.text).toBe('Hello & world')
    const attrs = (await new HtmlCleanExecutor().execute(
      context({
        html: '<div id="main" class="x" data-id="7"><a href="/a" class="link" onclick="bad()">Go</a><script>x()</script></div>',
        preserveTags: defaultPreserveTags,
        preserveAttributes: 'id,name,href,data-*',
      }),
    )) as { text: string }
    expect(attrs.text).toBe(
      '<div id="main" data-id="7"><a href="/a">Go</a></div>',
    )
    const stripped = (await new HtmlCleanExecutor().execute(
      context({
        html: '<div class="x"><p>Hi</p></div>',
        preserveTags: '',
      }),
    )) as { text: string }
    expect(stripped.text).toBe('Hi')
    const tags = (await new HtmlCleanExecutor().execute(
      context({
        html: '<div><p>Hi <b>there</b></p><script>x()</script><span>tail</span></div>',
        preserveTags: 'div,b',
        clearAttributes: false,
      }),
    )) as { text: string }
    expect(tags.text).toBe('<div>Hi <b>there</b>tail</div>')
  })

  it('controls HTML whitespace characters independently', async () => {
    const html = '<div>\t A\u3000B\r\nC </div>'
    const defaults = (await new HtmlCleanExecutor().execute(
      context({ html, preserveTags: 'div' }),
    )) as { text: string }
    expect(defaults.text).toBe('<div>\t A\u3000B\nC </div>')

    const preserveCr = (await new HtmlCleanExecutor().execute(
      context({
        html,
        preserveTags: 'div',
        preserveCarriageReturns: true,
      }),
    )) as { text: string }
    expect(preserveCr.text).toBe('<div>\t A\u3000B\r\nC </div>')

    const cleaned = (await new HtmlCleanExecutor().execute(
      context({
        html,
        preserveTags: 'div',
        preserveSpaces: false,
        preserveTabs: false,
        preserveLineFeeds: true,
        preserveCarriageReturns: false,
        preserveOtherWhitespace: false,
      }),
    )) as { text: string }
    expect(cleaned.text).toBe('<div>AB\nC</div>')

    const textOnly = (await new HtmlCleanExecutor().execute(
      context({
        html: '<p>\tA  B\nC</p>',
        textOnly: true,
      }),
    )) as { text: string }
    expect(textOnly.text).toBe('\tA  B\nC')
  })

  it('writes, reads and checks files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dm-file-'))
    try {
      const target = join(dir, 'nested', 'a.txt')
      await new FolderCreateExecutor().execute(context({ path: join(dir, 'nested') }))
      await new FileReadWriteExecutor().execute(
        context({ operation: 'write', path: target, text: 'hello' }),
      )
      const read = (await new FileReadWriteExecutor().execute(
        context({ path: target }),
      )) as { value: string }
      expect(read.value).toBe('hello')
      const exists = await new PathExistsExecutor().execute(
        context({ path: target }),
      )
      expect(exists).toMatchObject({ exists: true, isFile: true })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('splits file paths into directory, file name and extension', async () => {
    const executor = new FilePathExecutor()
    const separator = process.platform === 'win32' ? '\\' : '/'
    const filename = join('data', 'report.tar.gz')
    const full = (await executor.execute(
      context({ path: filename }),
    )) as {
      path: string
      fileName: string
      fileNameWithExt: string
      ext: string
    }
    expect(full).toEqual({
      path: `data${separator}`,
      fileName: 'report.tar',
      fileNameWithExt: 'report.tar.gz',
      ext: 'gz',
    })
    const missingDir = (await executor.execute(
      context({ path: 'readme' }),
    )) as {
      path: string
      fileName: string
      fileNameWithExt: string
      ext: string
    }
    expect(missingDir).toEqual({
      path: '',
      fileName: 'readme',
      fileNameWithExt: 'readme',
      ext: '',
    })
    const dotFile = (await executor.execute(
      context({ path: '.env' }),
    )) as {
      path: string
      fileName: string
      fileNameWithExt: string
      ext: string
    }
    expect(dotFile).toEqual({
      path: '',
      fileName: '',
      fileNameWithExt: '.env',
      ext: 'env',
    })
    if (process.platform === 'win32') {
      const windowsPath = (await executor.execute(
        context({ path: 'C:\\data\\report.pdf' }),
      )) as {
        path: string
        fileName: string
        fileNameWithExt: string
        ext: string
      }
      expect(windowsPath).toEqual({
        path: 'C:\\data\\',
        fileName: 'report',
        fileNameWithExt: 'report.pdf',
        ext: 'pdf',
      })
    }
  })

  it('lists directory files with optional recursive subdirectories', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dm-files-'))
    try {
      const folder = new FolderCreateExecutor()
      const writer = new FileReadWriteExecutor()
      await folder.execute(context({ path: join(dir, 'sub') }))
      await writer.execute(
        context({ operation: 'write', path: join(dir, 'a.txt'), text: 'a' }),
      )
      await writer.execute(
        context({ operation: 'write', path: join(dir, 'c.json'), text: '{}' }),
      )
      await writer.execute(
        context({
          operation: 'write',
          path: join(dir, 'sub', 'b.txt'),
          text: 'b',
        }),
      )
      const files = new FilesExecutor()
      const flat = (await files.execute(context({ path: dir }))) as {
        files: string[]
        count: number
      }
      expect(flat.files).toEqual([join(dir, 'a.txt'), join(dir, 'c.json')])
      expect(flat.count).toBe(2)
      const recursive = (await files.execute(
        context({ path: dir, includeSubdirectories: true }),
      )) as {
        files: string[]
        count: number
      }
      expect(recursive.files).toEqual([
        join(dir, 'a.txt'),
        join(dir, 'c.json'),
        join(dir, 'sub', 'b.txt'),
      ])
      expect(recursive.count).toBe(3)
      const filtered = (await files.execute(
        context({
          path: dir,
          includeSubdirectories: true,
          extensions: ['json', '.TXT'],
        }),
      )) as { files: string[]; count: number }
      expect(filtered.files).toEqual([
        join(dir, 'a.txt'),
        join(dir, 'c.json'),
        join(dir, 'sub', 'b.txt'),
      ])
      const jsonOnly = (await files.execute(
        context({ path: dir, extensions: ['json'] }),
      )) as { files: string[]; count: number }
      expect(jsonOnly.files).toEqual([join(dir, 'c.json')])
      expect(jsonOnly.count).toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
