'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, Loader2, RefreshCw, X, Zap, ZapOff } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { CHAT_IMAGE_LONGEST_SIDE_PX } from '@/shared/contracts/chat-constants';
import { Dialog, DialogContent, DialogTitle } from '@/frontend/ui/primitives/dialog';

/**
 * The composer's camera (ADR-0267).
 *
 * A live viewfinder rather than `capture` on the file input: the input is the
 * phone's own camera app on a phone and a file dialog on a desktop, and it
 * cannot flip, light the subject or shoot a second picture into the same
 * message. `getUserMedia` can, and the Scanner already proved it works inside
 * the shell's WebView (ADR-0035).
 *
 * A shot is decoded to a 1600 px JPEG and handed to the composer's own staging
 * path, so the upload, the quota and the preview are the ones the paperclip
 * already uses. The viewfinder stays open for the next shot, as WhatsApp's
 * does; closing it leaves the shots staged behind the send button.
 *
 * The words arrive as props from the copy source the composer's reference
 * component owns, so neither client can name the shutter differently.
 */
export interface ChatCameraLabels {
  title: string;
  capture: string;
  close: string;
  flip: string;
  flashOn: string;
  flashOff: string;
  starting: string;
  denied: string;
  unavailable: string;
  failed: string;
  retry: string;
}

type CameraStatus = 'starting' | 'ready' | 'error';
type Facing = 'environment' | 'user';

/** The JPEG's quality: a 1600 px shot lands well under the 4 MB ceiling. */
const CAPTURE_QUALITY = 0.9;

function cameraErrorText(caught: unknown, labels: ChatCameraLabels): string {
  const name = caught instanceof DOMException ? caught.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return labels.denied;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return labels.unavailable;
  return labels.failed;
}

/**
 * The frame, scaled so its longest side is the contract's picture width and
 * drawn to a canvas. Re-encoding through a canvas is also what strips the
 * photo's EXIF — including where it was taken.
 */
async function frameToJpeg(video: HTMLVideoElement): Promise<File> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('camera frame is not ready');

  const scale = Math.min(1, CHAT_IMAGE_LONGEST_SIDE_PX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('camera canvas is unavailable');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', CAPTURE_QUALITY)
  );
  if (!blob) throw new Error('camera capture is empty');
  return new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
}

export function ChatCameraCapture({
  open,
  onOpenChange,
  labels,
  onCapture,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labels: ChatCameraLabels;
  /** A shot, already a JPEG under the contract's picture bounds. */
  onCapture: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<Facing>('environment');
  const [status, setStatus] = useState<CameraStatus>('starting');
  const [error, setError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [shots, setShots] = useState<{ url: string; at: number } | null>(null);
  const [flush, setFlush] = useState(false);
  const [busy, setBusy] = useState(false);
  /** A retry re-runs the stream effect without changing the facing. */
  const [attempt, setAttempt] = useState(0);
  /**
   * The words are read through a ref: the parent rebuilds the label object on
   * every render, and a dependency on it would restart the camera each time.
   */
  const labelsRef = useRef(labels);
  labelsRef.current = labels;

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) for (const track of stream.getTracks()) track.stop();
    const video = videoRef.current;
    if (video) video.srcObject = null;
  }, []);

  // One stream per open viewfinder and per facing: a flip stops the old one
  // before the new one asks, so two rear cameras never compete on a phone.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setStatus('starting');
    setError(null);
    setTorchAvailable(false);
    setTorchOn(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setError(labelsRef.current.unavailable);
      return;
    }

    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (!live) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.() as unknown as
          (MediaTrackCapabilities & { torch?: boolean }) | undefined;
        setTorchAvailable(Boolean(capabilities?.torch));
        setStatus('ready');
      } catch (caught) {
        stopStream();
        setStatus('error');
        setError(cameraErrorText(caught, labelsRef.current));
      }
    })();

    return () => {
      live = false;
      stopStream();
    };
  }, [open, facing, attempt, stopStream]);

  // The thumbnail of the last shot is an object URL; the next one returns it.
  useEffect(() => {
    return () => {
      if (shots?.url) URL.revokeObjectURL(shots.url);
    };
  }, [shots]);

  async function shoot() {
    const video = videoRef.current;
    if (!video || status !== 'ready' || busy) return;
    setBusy(true);
    try {
      const file = await frameToJpeg(video);
      onCapture(file);
      setFlush(true);
      window.setTimeout(() => setFlush(false), 140);
      setShots((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return { url: URL.createObjectURL(file), at: Date.now() };
      });
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        phone="sheet"
        hideClose
        aria-describedby={undefined}
        className="h-dvh max-h-dvh w-full max-w-none overflow-hidden border-0 bg-black p-0 text-white sm:h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-2rem)] sm:max-w-2xl"
      >
        <DialogTitle className="sr-only">{labels.title}</DialogTitle>
        <div className="fixed inset-0 flex flex-col overflow-hidden bg-black">
          <video
            ref={videoRef}
            aria-label={labels.title}
            autoPlay
            muted
            playsInline
            className={cn(
              'absolute inset-0 h-full w-full object-cover',
              facing === 'user' && 'scale-x-[-1]'
            )}
          />

          {status !== 'ready' ? (
            <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              {status === 'starting' ? (
                <>
                  <Loader2 size={26} className="animate-spin text-white/70" aria-hidden />
                  <p className="text-sm text-white/80">{labels.starting}</p>
                </>
              ) : (
                <>
                  <Camera size={26} className="text-white/60" aria-hidden />
                  <p className="max-w-xs text-sm leading-relaxed text-white/85">{error}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setAttempt((value) => value + 1);
                    }}
                    className="rounded-full bg-white/15 px-4 py-2 text-xs font-medium text-white"
                  >
                    {labels.retry}
                  </button>
                </>
              )}
            </div>
          ) : null}

          <div className="relative z-10 flex items-center gap-2 p-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={labels.close}
              className="grid size-10 place-items-center rounded-full bg-black/40 text-white"
            >
              <X size={18} aria-hidden />
            </button>
            <span className="flex-1" />
            {torchAvailable ? (
              <button
                type="button"
                onClick={() => void toggleTorch()}
                aria-label={torchOn ? labels.flashOff : labels.flashOn}
                aria-pressed={torchOn}
                className={cn(
                  'grid size-10 place-items-center rounded-full text-white',
                  torchOn ? 'bg-amber-400/90 text-black' : 'bg-black/40'
                )}
              >
                {torchOn ? <Zap size={17} aria-hidden /> : <ZapOff size={17} aria-hidden />}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() =>
                setFacing((value) => (value === 'environment' ? 'user' : 'environment'))
              }
              aria-label={labels.flip}
              className="grid size-10 place-items-center rounded-full bg-black/40 text-white"
            >
              <RefreshCw size={17} aria-hidden />
            </button>
          </div>

          <span className="flex-1" />

          <div className="relative z-10 flex items-center justify-between gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <span className="grid size-11 place-items-center">
              {shots ? (
                // The last shot, so a second one is visibly a second one. The
                // image is a preview only; the staged tile in the composer is
                // what opens the viewer.
                <img
                  src={shots.url}
                  alt=""
                  className="size-11 rounded-lg object-cover ring-1 ring-white/30"
                />
              ) : null}
            </span>

            <button
              type="button"
              onClick={() => void shoot()}
              disabled={status !== 'ready' || busy}
              aria-label={labels.capture}
              className={cn(
                'grid size-[72px] place-items-center rounded-full border-4 border-white/80 bg-white/10 transition-transform active:scale-95 disabled:opacity-40',
                busy && 'animate-pulse'
              )}
            >
              <span className="size-14 rounded-full bg-white" aria-hidden />
            </button>

            <span className="grid size-11 place-items-center">
              {shots ? <Check size={18} className="text-emerald-400" aria-hidden /> : null}
            </span>
          </div>

          {/* The shutter's own flash: the frame the sensor just read. */}
          {flush ? (
            <span className="pointer-events-none absolute inset-0 z-20 bg-white/80" aria-hidden />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
