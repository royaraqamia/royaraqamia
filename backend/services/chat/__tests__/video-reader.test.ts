import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  VideoReadError,
  createVideoReader,
  type VideoReadFailure,
} from '@/backend/services/chat/video-reader';

const PROBE_OK = {
  format: { duration: '5.000000' },
  streams: [
    { codec_type: 'video', codec_name: 'h264', duration: '5.000000' },
    { codec_type: 'audio', codec_name: 'aac', duration: '5.000000' },
  ],
};

async function executable(directory: string, name: string, body: string): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, `#!/usr/bin/env node\n${body}\n`);
  await chmod(path, 0o755);
  return path;
}

function probeScript(payload: unknown): string {
  return `process.stdout.write(${JSON.stringify(JSON.stringify(payload))});`;
}

function ffmpegScript(): string {
  return [
    `const args = process.argv.slice(2);`,
    `if (args.includes('image2pipe')) {`,
    `  process.stdout.write(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));`,
    `} else if (args.includes('wav')) {`,
    `  process.stdout.write(Buffer.alloc(64, 1));`,
    `} else {`,
    `  process.exit(1);`,
    `}`,
  ].join('\n');
}

describe('the bounded video reader (ADR-0307)', () => {
  let directory = '';
  let ffmpeg = '';
  let ffprobeOk = '';
  let ffprobeSilent = '';
  let ffprobeLong = '';
  let ffprobeBadCodec = '';
  let ffprobeBroken = '';
  let ffprobeMissingVideo = '';
  let ffmpegHang = '';

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'video-reader-test-'));
    ffmpeg = await executable(directory, 'ffmpeg', ffmpegScript());
    ffmpegHang = await executable(directory, 'ffmpeg-hang', 'setTimeout(() => {}, 10_000);');
    ffprobeOk = await executable(directory, 'ffprobe-ok', probeScript(PROBE_OK));
    ffprobeSilent = await executable(
      directory,
      'ffprobe-silent',
      probeScript({
        format: { duration: '2.0' },
        streams: [{ codec_type: 'video', codec_name: 'vp9', duration: '2.0' }],
      })
    );
    ffprobeLong = await executable(
      directory,
      'ffprobe-long',
      probeScript({
        format: { duration: '20.0' },
        streams: [{ codec_type: 'video', codec_name: 'h264', duration: '20.0' }],
      })
    );
    ffprobeBadCodec = await executable(
      directory,
      'ffprobe-bad-codec',
      probeScript({
        format: { duration: '2.0' },
        streams: [{ codec_type: 'video', codec_name: 'wmv3', duration: '2.0' }],
      })
    );
    ffprobeMissingVideo = await executable(
      directory,
      'ffprobe-no-video',
      probeScript({ format: { duration: '2.0' }, streams: [{ codec_type: 'audio' }] })
    );
    ffprobeBroken = await executable(
      directory,
      'ffprobe-broken',
      "process.stdout.write('not json');"
    );
  });

  afterAll(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  async function refused(promise: Promise<unknown>): Promise<VideoReadFailure> {
    try {
      await promise;
    } catch (error) {
      expect(error).toBeInstanceOf(VideoReadError);
      return (error as VideoReadError).reason;
    }
    throw new Error('expected the video reader to refuse');
  }

  it('extracts bounded JPEG frames and a 16 kHz WAV audio track', async () => {
    const reader = createVideoReader({ ffmpegPath: ffmpeg, ffprobePath: ffprobeOk });
    const reading = await reader.read(new Uint8Array([1, 2, 3]), 'video/mp4', Date.now() + 5_000);

    expect(reading.durationMs).toBe(5_000);
    expect(reading.frames).toHaveLength(3);
    expect(reading.frames[0]).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    expect(reading.audio).toEqual(new Uint8Array(64).fill(1));
  });

  it('reads a video with no audio track as frames alone', async () => {
    const reader = createVideoReader({ ffmpegPath: ffmpeg, ffprobePath: ffprobeSilent });
    const reading = await reader.read(new Uint8Array([1]), 'video/webm', Date.now() + 5_000);

    expect(reading.durationMs).toBe(2_000);
    expect(reading.frames).toHaveLength(3);
    expect(reading.audio).toBeNull();
  });

  it('caps the number of extracted frames at the frame bound', async () => {
    const reader = createVideoReader({
      ffmpegPath: ffmpeg,
      ffprobePath: ffprobeOk,
      maxFrames: 1,
    });
    const reading = await reader.read(new Uint8Array([1]), 'video/mp4', Date.now() + 5_000);
    expect(reading.frames).toHaveLength(1);
  });

  it('refuses an over-duration video before extracting frames', async () => {
    const reader = createVideoReader({
      ffmpegPath: ffmpeg,
      ffprobePath: ffprobeLong,
      maxDurationMs: 5_000,
    });
    expect(await refused(reader.read(new Uint8Array([1]), 'video/mp4', Date.now() + 5_000))).toBe(
      'tooLong'
    );
  });

  it('refuses an unsupported codec and a missing video stream', async () => {
    const badCodec = createVideoReader({ ffmpegPath: ffmpeg, ffprobePath: ffprobeBadCodec });
    expect(await refused(badCodec.read(new Uint8Array([1]), 'video/mp4', Date.now() + 5_000))).toBe(
      'unsupported'
    );
    const noVideo = createVideoReader({ ffmpegPath: ffmpeg, ffprobePath: ffprobeMissingVideo });
    expect(await refused(noVideo.read(new Uint8Array([1]), 'video/mp4', Date.now() + 5_000))).toBe(
      'unsupported'
    );
  });

  it('refuses an unsupported container, oversized bytes and broken probe output', async () => {
    const reader = createVideoReader({
      ffmpegPath: ffmpeg,
      ffprobePath: ffprobeBroken,
      maxBytes: 2,
    });
    expect(
      await refused(reader.read(new Uint8Array([1, 2, 3]), 'video/mp4', Date.now() + 5_000))
    ).toBe('tooLarge');
    expect(
      await refused(reader.read(new Uint8Array([1]), 'video/quicktime', Date.now() + 5_000))
    ).toBe('unsupported');
    expect(await refused(reader.read(new Uint8Array([1]), 'video/mp4', Date.now() + 5_000))).toBe(
      'broken'
    );
  });

  it('stops a hung extraction at the processing deadline', async () => {
    const reader = createVideoReader({
      ffmpegPath: ffmpegHang,
      ffprobePath: ffprobeOk,
      maxMs: 400,
    });
    expect(await refused(reader.read(new Uint8Array([1]), 'video/mp4', Date.now() + 5_000))).toBe(
      'timeout'
    );
  });

  describe.runIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0)(
    'with the runtime ffmpeg installed',
    () => {
      it('decodes a generated mp4 into frames and a WAV', async () => {
        const fixtureDir = await mkdtemp(join(tmpdir(), 'video-reader-fixture-'));
        try {
          const fixture = join(fixtureDir, 'clip.mp4');
          const made = spawnSync(
            'ffmpeg',
            [
              '-y',
              '-loglevel',
              'error',
              '-f',
              'lavfi',
              '-i',
              'testsrc=size=160x120:rate=10:duration=1',
              '-f',
              'lavfi',
              '-i',
              'sine=frequency=440:sample_rate=44100:duration=1',
              '-shortest',
              '-c:v',
              'libx264',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-movflags',
              '+faststart',
              fixture,
            ],
            { stdio: 'ignore' }
          );
          expect(made.status).toBe(0);
          const { readFile } = await import('node:fs/promises');
          const bytes = await readFile(fixture);
          const reading = await createVideoReader().read(
            new Uint8Array(bytes),
            'video/mp4',
            Date.now() + 10_000
          );
          expect(reading.frames).toHaveLength(3);
          expect(reading.frames[0]?.[0]).toBe(0xff);
          expect(reading.frames[0]?.[1]).toBe(0xd8);
          expect(reading.audio?.byteLength).toBeGreaterThan(44);
          expect(Buffer.from(reading.audio?.slice(0, 4) ?? []).toString('ascii')).toBe('RIFF');
        } finally {
          await rm(fixtureDir, { recursive: true, force: true });
        }
      }, 20_000);
    }
  );
});
