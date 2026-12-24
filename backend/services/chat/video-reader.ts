import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CHAT_VIDEO_AUDIO_MAX_BYTES,
  CHAT_VIDEO_FRAME_MAX_BYTES,
  CHAT_VIDEO_FRAME_MAX_PX,
  CHAT_VIDEO_FRAMES_MAX,
  CHAT_VIDEO_MAX_BYTES,
  CHAT_VIDEO_MAX_MS,
  CHAT_VIDEO_READ_TIMEOUT_MS,
  chatAttachmentIsSupportedVideo,
} from '@/shared/contracts/chat-constants';

/**
 * A bounded video read for one assistant turn (ADR-0307).
 *
 * The provider takes text and image parts, never a video file, so the turn
 * opens the upload on the origin where ffmpeg already lives (ADR-0302), takes a
 * small set of evenly spaced JPEG frames and extracts the audio track as a
 * 16 kHz mono WAV for the existing speech transcriber. Every stage is bounded
 * by bytes, duration, frame count and wall clock; a file outside the cap is an
 * explicit refusal, never a guess at what the video says.
 */

export type VideoReadFailure = 'unsupported' | 'tooLarge' | 'tooLong' | 'timeout' | 'broken';

/** The video reader refused a file; the turn maps it to one sentence. */
export class VideoReadError extends Error {
  constructor(readonly reason: VideoReadFailure) {
    super(`video read refused: ${reason}`);
    this.name = 'VideoReadError';
  }
}

export interface VideoReading {
  /** JPEG frames sampled across the duration, at most `CHAT_VIDEO_FRAMES_MAX`. */
  frames: Uint8Array[];
  /** The audio track as normalized 16 kHz mono WAV, or `null` when there is none. */
  audio: Uint8Array | null;
  durationMs: number;
}

export interface VideoReader {
  read(bytes: Uint8Array, mimeType: string, deadline: number): Promise<VideoReading>;
}

export interface VideoReaderOptions {
  /** The binary on PATH in the origin image; tests may point at their own. */
  ffmpegPath?: string;
  ffprobePath?: string;
  maxBytes?: number;
  maxDurationMs?: number;
  maxFrames?: number;
  maxMs?: number;
}

const VIDEO_EXTENSION: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
};

/** Codecs ffmpeg on the origin decodes for the supported containers. */
const VIDEO_CODECS = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1', 'mpeg4', 'theora']);

interface ProcessResult {
  stdout: Buffer;
}

/**
 * Run one bounded child process. stdout is capped as it arrives so a refusal
 * cannot allocate past its own limit, and the whole call respects `timeoutMs`.
 */
function runProcess(
  binary: string,
  args: string[],
  options: { timeoutMs: number; maxStdoutBytes: number }
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (error: VideoReadError | null, value?: ProcessResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) {
        child.kill('SIGKILL');
        reject(error);
      } else if (value) {
        resolve(value);
      }
    };

    timer = setTimeout(() => finish(new VideoReadError('timeout')), Math.max(1, options.timeoutMs));
    child.on('error', () => finish(new VideoReadError('broken')));
    child.stderr.on('data', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > options.maxStdoutBytes) {
        finish(new VideoReadError('tooLarge'));
        return;
      }
      chunks.push(chunk);
    });
    child.on('close', (code) => {
      if (code === 0) finish(null, { stdout: Buffer.concat(chunks) });
      else finish(new VideoReadError('broken'));
    });
  });
}

interface ProbeStream {
  codec_type?: unknown;
  codec_name?: unknown;
  duration?: unknown;
}

interface ProbePayload {
  format?: { duration?: unknown };
  streams?: unknown;
}

function probeSeconds(payload: ProbePayload, streams: ProbeStream[]): number {
  const candidates = [payload.format?.duration, ...streams.map((stream) => stream.duration)];
  for (const value of candidates) {
    const seconds = typeof value === 'string' ? Number.parseFloat(value) : Number(value);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
  }
  return Number.NaN;
}

export function createVideoReader(options: VideoReaderOptions = {}): VideoReader {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg';
  const ffprobePath = options.ffprobePath ?? 'ffprobe';
  const maxBytes = options.maxBytes ?? CHAT_VIDEO_MAX_BYTES;
  const maxDurationMs = options.maxDurationMs ?? CHAT_VIDEO_MAX_MS;
  const maxFrames = Math.max(1, options.maxFrames ?? CHAT_VIDEO_FRAMES_MAX);
  const maxMs = options.maxMs ?? CHAT_VIDEO_READ_TIMEOUT_MS;

  return {
    async read(bytes, mimeType, deadline) {
      if (!chatAttachmentIsSupportedVideo(mimeType)) {
        throw new VideoReadError('unsupported');
      }
      if (bytes.byteLength > maxBytes) {
        throw new VideoReadError('tooLarge');
      }

      const started = Date.now();
      const endAt = Math.min(deadline, started + maxMs);
      const remaining = () => endAt - Date.now();
      const timeoutFor = () => {
        const left = remaining();
        if (left <= 0) throw new VideoReadError('timeout');
        return left;
      };

      const normalizedMime = mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
      const extension = VIDEO_EXTENSION[normalizedMime] ?? 'bin';
      let directory: string | null = null;

      try {
        directory = await mkdtemp(join(tmpdir(), 'chat-video-'));
        const inputPath = join(directory, `input.${extension}`);
        await writeFile(inputPath, bytes);

        const probe = await runProcess(
          ffprobePath,
          ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
          { timeoutMs: timeoutFor(), maxStdoutBytes: 1024 * 1024 }
        );

        let payload: ProbePayload;
        try {
          payload = JSON.parse(probe.stdout.toString('utf8')) as ProbePayload;
        } catch {
          throw new VideoReadError('broken');
        }
        const streams = Array.isArray(payload.streams)
          ? (payload.streams.filter(
              (stream): stream is ProbeStream => typeof stream === 'object' && stream !== null
            ) as ProbeStream[])
          : [];
        const video = streams.find((stream) => stream.codec_type === 'video');
        if (!video) throw new VideoReadError('unsupported');
        const codec = typeof video.codec_name === 'string' ? video.codec_name.toLowerCase() : '';
        if (!VIDEO_CODECS.has(codec)) throw new VideoReadError('unsupported');

        const seconds = probeSeconds(payload, streams);
        if (!Number.isFinite(seconds) || seconds <= 0) throw new VideoReadError('broken');
        const durationMs = Math.round(seconds * 1000);
        if (durationMs > maxDurationMs) throw new VideoReadError('tooLong');

        const frames: Uint8Array[] = [];
        const frameCount = Math.min(maxFrames, CHAT_VIDEO_FRAMES_MAX);
        for (let index = 0; index < frameCount; index += 1) {
          const at = ((index + 0.5) * seconds) / frameCount;
          try {
            const frame = await runProcess(
              ffmpegPath,
              [
                '-nostdin',
                '-hide_banner',
                '-loglevel',
                'error',
                '-ss',
                at.toFixed(3),
                '-i',
                inputPath,
                '-frames:v',
                '1',
                '-an',
                '-sn',
                '-dn',
                '-vf',
                `scale='min(${CHAT_VIDEO_FRAME_MAX_PX},iw)':'min(${CHAT_VIDEO_FRAME_MAX_PX},ih)':force_original_aspect_ratio=decrease`,
                '-f',
                'image2pipe',
                '-vcodec',
                'mjpeg',
                '-q:v',
                '4',
                'pipe:1',
              ],
              {
                timeoutMs: timeoutFor(),
                maxStdoutBytes: CHAT_VIDEO_FRAME_MAX_BYTES,
              }
            );
            if (frame.stdout.byteLength > 0) frames.push(new Uint8Array(frame.stdout));
          } catch (error) {
            if (error instanceof VideoReadError && error.reason === 'timeout') throw error;
            // A seek that lands on no decodable frame is skipped; if every seek
            // fails the file is refused below rather than sent as a guess.
          }
        }
        if (frames.length === 0) throw new VideoReadError('broken');

        let audio: Uint8Array | null = null;
        const hasAudio = streams.some((stream) => stream.codec_type === 'audio');
        if (hasAudio) {
          const wav = await runProcess(
            ffmpegPath,
            [
              '-nostdin',
              '-hide_banner',
              '-loglevel',
              'error',
              '-i',
              inputPath,
              '-vn',
              '-sn',
              '-dn',
              '-ac',
              '1',
              '-ar',
              '16000',
              '-t',
              String(maxDurationMs / 1000),
              '-f',
              'wav',
              'pipe:1',
            ],
            {
              timeoutMs: timeoutFor(),
              maxStdoutBytes: CHAT_VIDEO_AUDIO_MAX_BYTES,
            }
          );
          if (wav.stdout.byteLength > 44) audio = new Uint8Array(wav.stdout);
          else throw new VideoReadError('broken');
        }

        return { frames, audio, durationMs };
      } catch (error) {
        if (error instanceof VideoReadError) throw error;
        if (Date.now() >= endAt) throw new VideoReadError('timeout');
        throw new VideoReadError('broken');
      } finally {
        if (directory) {
          await rm(directory, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    },
  };
}
