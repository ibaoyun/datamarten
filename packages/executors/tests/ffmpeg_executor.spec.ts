import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import { systemDownloadsDir } from '../src/downloads_dir.ts'
import {
  FfmpegExecutor,
  resolveFfmpegOutputFile,
  type FfmpegOperation,
} from '../src/index.ts'

function context(input: unknown): NodeExecutorContext {
  return {
    node: { typeKey: 'ffmpeg.test' } as never,
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext: {} as never,
  }
}

function fakeRunner(calls: string[][], exitCode = 0) {
  return async (command: { args: string[] }) => {
    calls.push(command.args)
    return { stdout: '', stderr: '', exitCode }
  }
}

function executor(
  operation: FfmpegOperation,
  calls: string[][],
): FfmpegExecutor {
  return new FfmpegExecutor(operation, {
    runner: fakeRunner(calls),
  })
}

describe('ffmpeg executors', () => {
  it('builds transcode arguments', async () => {
    const calls: string[][] = []
    const result = (await executor('transcode', calls).execute(
      context({
        inputFile: 'in.mov',
        outputFile: 'out.mp4',
        videoCodec: 'libx264',
        audioCodec: 'aac',
        bitrate: '2M',
      }),
    )) as Record<string, unknown>

    expect(calls[0]).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      'in.mov',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-b:v',
      '2M',
      'out.mp4',
    ])
    expect(result).toMatchObject({
      ok: true,
      exitCode: 0,
      outputFile: 'out.mp4',
    })
  })

  it('builds trim, audio, gif, and download arguments', async () => {
    const calls: string[][] = []
    await executor('trim', calls).execute(
      context({
        inputFile: 'in.mp4',
        outputFile: 'clip.mp4',
        start: '5',
        duration: '10',
      }),
    )
    await executor('extract_audio', calls).execute(
      context({
        inputFile: 'in.mp4',
        outputFile: 'out.mp3',
        bitrate: '128k',
      }),
    )
    await executor('gif', calls).execute(
      context({
        inputFile: 'in.mp4',
        outputFile: 'out.gif',
        duration: '3',
        fps: 12,
        width: 320,
      }),
    )
    await executor('download', calls).execute(
      context({
        url: 'https://example.com/v.mp4',
        outputFile: 'v.mp4',
      }),
    )

    expect(calls[0]).toContain('-c')
    expect(calls[0]).toEqual(
      expect.arrayContaining(['-ss', '5', '-t', '10', '-c', 'copy']),
    )
    expect(calls[1]).toEqual(
      expect.arrayContaining(['-vn', '-c:a', 'libmp3lame', '-b:a', '128k']),
    )
    expect(calls[2]).toEqual(
      expect.arrayContaining([
        '-vf',
        'fps=12,scale=320:-1:flags=lanczos',
      ]),
    )
    expect(calls[3]).toEqual(
      expect.arrayContaining([
        '-i',
        'https://example.com/v.mp4',
        '-c',
        'copy',
        'v.mp4',
      ]),
    )
  })


  it('splits output directory and filename and normalizes extensions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'datamarten-ffmpeg-out-'))
    try {
      const calls: string[][] = []
      const transcode = (await executor('transcode', calls).execute(
        context({ inputFile: 'C:/videos/in.mov', path: directory }),
      )) as Record<string, unknown>
      expect(transcode.outputFile).toBe(join(directory, 'in.mp4'))

      const trim = (await executor('trim', calls).execute(
        context({
          inputFile: 'C:/videos/in.mov',
          path: directory,
          filename: 'clip',
        }),
      )) as Record<string, unknown>
      expect(trim.outputFile).toBe(join(directory, 'clip.mov'))

      const audio = (await executor('extract_audio', calls).execute(
        context({
          inputFile: 'in.mp4',
          path: directory,
          filename: 'voice.wav',
          format: 'mp3',
        }),
      )) as Record<string, unknown>
      expect(audio.outputFile).toBe(join(directory, 'voice.mp3'))

      const audioDefault = (await executor('extract_audio', calls).execute(
        context({
          inputFile: 'C:/videos/in.mp4',
          path: directory,
          format: 'wav',
        }),
      )) as Record<string, unknown>
      expect(audioDefault.outputFile).toBe(join(directory, 'in.wav'))

      const gif = (await executor('gif', calls).execute(
        context({
          inputFile: 'C:/videos/in.mp4',
          path: directory,
          filename: 'anim.png',
        }),
      )) as Record<string, unknown>
      expect(gif.outputFile).toBe(join(directory, 'anim.gif'))

      expect(calls[calls.length - 1]?.at(-1)).toBe(join(directory, 'anim.gif'))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('resolves download filenames and extensions from the source', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'datamarten-ffmpeg-dl-'))
    const server = createServer((request, response) => {
      if (request.url === '/download') {
        response.writeHead(200, {
          'content-type': 'video/webm',
          'content-disposition': 'attachment; filename="source-name.webm"',
        })
        response.end()
        return
      }
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/download' })
        response.end()
        return
      }
      response.writeHead(404)
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    try {
      const fromUrl = await resolveFfmpegOutputFile('download', {
        url: 'https://example.com/media/clip.webm',
        path: directory,
      })
      expect(fromUrl).toBe(join(directory, 'clip.webm'))

      const withName = await resolveFfmpegOutputFile('download', {
        url: 'https://example.com/media/clip.webm',
        path: directory,
        filename: 'saved',
      })
      expect(withName).toBe(join(directory, 'saved.webm'))

      const withWrongExt = await resolveFfmpegOutputFile('download', {
        url: 'https://example.com/media/clip.webm',
        path: directory,
        filename: 'saved.txt',
      })
      expect(withWrongExt).toBe(join(directory, 'saved.webm'))

      const probed = await resolveFfmpegOutputFile('download', {
        url: `http://127.0.0.1:${port}/redirect`,
        path: directory,
      })
      expect(probed).toBe(join(directory, 'source-name.webm'))

      const guid = await resolveFfmpegOutputFile('download', {
        url: 'rtmp://example.com/',
        path: directory,
      })
      expect(guid.startsWith(join(directory, ''))).toBe(true)
      expect(guid).toMatch(/[0-9a-f-]{36}\.mp4$/u)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('defaults the output directory to the system Downloads folder', async () => {
    const outputFile = await resolveFfmpegOutputFile('transcode', {
      inputFile: 'C:/videos/in.mov',
      filename: 'clip',
    })
    expect(outputFile).toBe(join(systemDownloadsDir(), 'clip.mp4'))
  })

  it('passes raw arguments without a shell', async () => {
    const calls: string[][] = []
    await executor('run_raw', calls).execute(
      context({ args: ['-version'] }),
    )
    expect(calls[0]).toEqual(['-version'])
  })

  it('returns non-zero exits and rejects missing inputs', async () => {
    const calls: string[][] = []
    const failed = new FfmpegExecutor('transcode', {
      runner: fakeRunner(calls, 1),
    })
    expect(
      await failed.execute(
        context({ inputFile: 'a', outputFile: 'b' }),
      ),
    ).toMatchObject({ ok: false, exitCode: 1 })

    await expect(
      executor('transcode', []).execute(context({ outputFile: 'b' })),
    ).rejects.toThrow(/inputFile/)
    await expect(
      executor('run_raw', []).execute(context({ args: [1] })),
    ).rejects.toThrow(/string/)
  })
})
