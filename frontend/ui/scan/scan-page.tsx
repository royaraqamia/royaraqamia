'use client';

import { useEffect, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import {
  Camera,
  Flashlight,
  FlashlightOff,
  Loader2,
  RefreshCw,
  ScanBarcode,
  Square,
  Upload,
} from 'lucide-react';
import { Button } from '@/frontend/ui/primitives/button';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { Card, CardContent } from '@/frontend/ui/primitives/card';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { cn } from '@/frontend/shared/cn';
import { shellVersionFromUserAgent } from '@/frontend/shared/shell-update';
import { useSession } from '@/frontend/state/session-provider';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { recordScanHistory } from '@/frontend/api/scan-history';
import { scanHistoryRecord } from '@/shared/contracts/scan-history-constants';
import { scanScreenScope } from './scan-screen-scope';
import { ScanHistory } from './scan-history';
import { identityFromUser } from '@/frontend/shared/local-store/identity';
import { canRecordLocalUsage, recordLocalUsage } from '@/frontend/shared/plans/plan-limits';
import { useScannedCertificate } from '@/frontend/state/scan/use-scanned-certificate';
import { classifyScanPayload, truncateForDisplay } from '@/shared/contracts/scan';
import { SCAN_COPY } from './scan-copy';
import { scanFormatLabel, scanKindLabel } from './scan-labels';
import { computeFrameTransform, displayToFrame, frameToDisplay } from './overlay';
import {
  FrameGrabber,
  SCAN_MAX_FRAME_WIDTH,
  SCAN_MAX_UPLOAD_BYTES,
  codeAtPoint,
  createScanEngine,
  imageDataFromFile,
  largestCode,
  type ScanEngine,
} from './scanner';
import type { DetectedCode } from './scan-worker';

type Status = 'idle' | 'starting' | 'scanning' | 'result';

/**
 * The result surface only exists after a code has been read, so it stays out of
 * the Scanner's first paint — the same reason the decoder itself is lazy.
 */
const ScanResultCard = dynamic(
  tolerateChunkFailure('scan result card', () =>
    import('./scan-result-card').then((mod) => ({ default: mod.ScanResultCard }))
  ),
  { ssr: false }
);

/** How often a frame is handed to the decoder. Ten a second reads a steady hand. */
const SCAN_INTERVAL_MS = 120;

/** After a hit, ignore the same code for a moment so a rescan does not bounce back. */
const RESCAN_COOLDOWN_MS = 1200;

/** Consecutive decode failures that mean the decoder, not the frame, is broken. */
const SCAN_MAX_FRAME_ERRORS = 10;

/**
 * The first shell whose manifest declares `android.permission.CAMERA`.
 *
 * Below it, the app never asks Android for the camera, and the platform refuses
 * the WebView's request without drawing a dialog — Chrome then rejects
 * `getUserMedia` with `NotAllowedError`, the same error a visitor's own refusal
 * produces, and one no device setting can undo (ADR-0053). A visitor on such a
 * build needs the update the shell already offers, not a settings screen that
 * cannot help them.
 */
const SHELL_CAMERA_PERMISSION_CODE = 20006;

function cameraErrorMessage(caught: unknown, shellVersionCode: number | null): string {
  const name = caught instanceof DOMException ? caught.name : '';

  // A denial inside the shell has two causes that look identical from here, and
  // the shell's own version is what tells them apart: an installed build that
  // cannot ask for the camera at all, or one that asked and was refused.
  if ((name === 'NotAllowedError' || name === 'SecurityError') && shellVersionCode !== null) {
    return shellVersionCode < SHELL_CAMERA_PERMISSION_CODE
      ? SCAN_COPY.shellTooOld
      : SCAN_COPY.permissionDeniedApp;
  }

  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return SCAN_COPY.permissionDeniedWeb;
    case 'NotFoundError':
    case 'OverconstrainedError':
      return SCAN_COPY.noCamera;
    case 'NotReadableError':
      return SCAN_COPY.cameraBusy;
    default:
      return SCAN_COPY.cameraFailed;
  }
}

export function ScanPage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const engineRef = useRef<ScanEngine | null>(null);
  const enginePromiseRef = useRef<Promise<ScanEngine> | null>(null);
  const grabberRef = useRef<FrameGrabber | null>(null);
  const codesRef = useRef<DetectedCode[]>([]);
  const frameSizeRef = useRef<{ width: number; height: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  const disposedRef = useRef(false);
  const nextRunRef = useRef(0);
  const cooldownRef = useRef(0);
  const frameErrorsRef = useRef(0);
  const cameraSessionRef = useRef(0);
  const facingRef = useRef<'environment' | 'user'>('environment');
  const stopCameraRef = useRef<() => void>(() => {});
  const processFileRef = useRef<(file: File) => Promise<void>>(async () => {});

  const [status, setStatus] = useState<Status>('idle');
  const statusRef = useRef<Status>(status);
  statusRef.current = status;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [hit, setHit] = useState<{ rawValue: string; format: string } | null>(null);
  const [choices, setChoices] = useState<DetectedCode[] | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [historyToken, setHistoryToken] = useState(0);
  const { user, isLoading: sessionLoading } = useSession();
  const userId = user?.id ?? null;

  // The scanner registers its screen and nothing else: a decoded code can be
  // another member's row, so it never becomes a snapshot (ADR-0181, #1420).
  useScreenScope(scanScreenScope());

  const classification = hit ? classifyScanPayload(hit.rawValue) : null;
  const certificate = useScannedCertificate(hit?.rawValue ?? null);
  const formatLabel = hit ? scanFormatLabel(hit.format) : '';

  // Tear the camera and the worker down on unmount, whatever state we are in.
  useEffect(() => {
    return () => {
      disposedRef.current = true;
      cameraSessionRef.current += 1;
      runningRef.current = false;
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      const stream = streamRef.current;
      streamRef.current = null;
      if (stream) for (const track of stream.getTracks()) track.stop();
      engineRef.current?.dispose();
      engineRef.current = null;
      enginePromiseRef.current = null;
    };
  }, []);

  // A backgrounded tab is not a camera session: stop the stream as soon as the
  // page is hidden, and let a late getUserMedia answer resolve into nothing.
  useEffect(() => {
    function stopIfScanning() {
      if (
        statusRef.current === 'starting' ||
        statusRef.current === 'scanning' ||
        streamRef.current
      ) {
        stopCameraRef.current();
      }
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden' || document.hidden) stopIfScanning();
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stopIfScanning);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', stopIfScanning);
    };
  }, []);

  useEffect(() => {
    setLimitReached(false);
  }, [userId]);

  function ensureEngine(): Promise<ScanEngine> {
    if (!enginePromiseRef.current) {
      enginePromiseRef.current = createScanEngine()
        .then((engine) => {
          engineRef.current = engine;
          if (disposedRef.current) engine.dispose();
          return engine;
        })
        .catch((error) => {
          enginePromiseRef.current = null;
          throw error;
        });
    }
    return enginePromiseRef.current;
  }

  function clearOverlay() {
    const overlay = overlayRef.current;
    const context = overlay?.getContext('2d');
    if (overlay && context) context.clearRect(0, 0, overlay.width, overlay.height);
  }

  function currentTransform() {
    const video = videoRef.current;
    const overlay = overlayRef.current;
    const frame = frameSizeRef.current;
    if (!video || !overlay || !frame) return null;

    const boxWidth = video.clientWidth;
    const boxHeight = video.clientHeight;
    if (!boxWidth || !boxHeight) return null;

    return {
      boxWidth,
      boxHeight,
      overlay,
      transform: computeFrameTransform({
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        frameWidth: frame.width,
        frameHeight: frame.height,
        boxWidth,
        boxHeight,
      }),
    };
  }

  function drawOverlay() {
    const context = currentTransform();
    if (!context) return;
    const { boxWidth, boxHeight, overlay, transform } = context;

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(boxWidth * ratio);
    const pixelHeight = Math.round(boxHeight * ratio);
    if (overlay.width !== pixelWidth || overlay.height !== pixelHeight) {
      overlay.width = pixelWidth;
      overlay.height = pixelHeight;
    }

    const drawing = overlay.getContext('2d');
    if (!drawing) return;
    drawing.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawing.clearRect(0, 0, boxWidth, boxHeight);
    drawing.lineWidth = 3;
    drawing.strokeStyle = '#34d399';
    drawing.shadowColor = 'rgba(0,0,0,0.45)';
    drawing.shadowBlur = 6;

    for (const code of codesRef.current) {
      const corner = frameToDisplay(transform, code.box.x, code.box.y);
      drawing.strokeRect(
        corner.x,
        corner.y,
        code.box.width * transform.pxPerFrame,
        code.box.height * transform.pxPerFrame
      );
    }
  }

  function stopStream() {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) for (const track of stream.getTracks()) track.stop();
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchAvailable(false);
    setTorchOn(false);
  }

  function haltLoop() {
    runningRef.current = false;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }

  function stopCamera() {
    cameraSessionRef.current += 1;
    haltLoop();
    stopStream();
    codesRef.current = [];
    clearOverlay();
    setStatus('idle');
  }
  stopCameraRef.current = stopCamera;

  /**
   * One scan is one counted action (ADR-0093). It is counted on the device and
   * reported later, never sent from here. The device knows the visitor cap and,
   * once the account's caps are cached, the plan's cap too; a cold signed-in
   * device is let through and the server answers the truth when the count
   * replays.
   */
  function mayScan(): boolean {
    return canRecordLocalUsage(identityFromUser(user), 'scanner.scan');
  }

  /** The one place a decoded code becomes a result: camera and loop both stop. */
  function accept(code: DetectedCode) {
    if (!mayScan()) {
      // A refusal is not a pause: leaving the loop stopped but the stream live
      // mid-`scanning` keeps the camera on behind a preview that will never read
      // another frame. Close it exactly as a hit does, then say why.
      stopCamera();
      setChoices(null);
      setLimitReached(true);
      return;
    }
    recordLocalUsage(identityFromUser(user), 'scanner.scan');
    haltLoop();
    stopStream();
    if (typeof navigator.vibrate === 'function') navigator.vibrate(60);
    setError(null);
    setChoices(null);
    setLimitReached(false);
    setHit({ rawValue: code.rawValue, format: code.format });
    setStatus('result');

    // A signed-in member's scan also becomes a summary row (ADR-0205). The write
    // is fire-and-forget and carries no payload: the result is already on screen,
    // and a history that failed to save must not turn a successful scan into an
    // error the visitor has to read.
    if (user) {
      void recordScanHistory(scanHistoryRecord(classifyScanPayload(code.rawValue), code.format))
        .then(() => setHistoryToken((token) => token + 1))
        .catch(() => {});
    }
  }

  function scheduleFrame() {
    if (!runningRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => void tick());
  }

  async function tick() {
    rafRef.current = null;
    if (!runningRef.current) return;

    const video = videoRef.current;
    const engine = engineRef.current;
    const grabber = grabberRef.current;
    const now = performance.now();

    if (
      video &&
      engine &&
      grabber &&
      video.readyState >= 2 &&
      now >= nextRunRef.current &&
      now >= cooldownRef.current
    ) {
      nextRunRef.current = now + SCAN_INTERVAL_MS;
      const frame = grabber.grab(video, video.videoWidth, video.videoHeight, SCAN_MAX_FRAME_WIDTH);
      if (frame) {
        frameSizeRef.current = { width: frame.width, height: frame.height };
        try {
          const codes = await engine.detect(frame);
          if (!runningRef.current) return;
          frameErrorsRef.current = 0;
          codesRef.current = codes;
          drawOverlay();
          const pick = largestCode(codes);
          if (pick) {
            accept(pick);
            return;
          }
        } catch {
          // One undecodable frame is normal — a hand shakes, a frame blurs. Ten
          // in a row is a decoder that has stopped working (Chrome on Android
          // can lose its barcode service mid-session), and saying so beats a
          // preview that reads nothing until the visitor gives up.
          frameErrorsRef.current += 1;
          if (frameErrorsRef.current >= SCAN_MAX_FRAME_ERRORS) {
            stopCamera();
            setError(SCAN_COPY.decodeFailed);
            return;
          }
        }
      }
    }

    scheduleFrame();
  }

  async function startCamera() {
    setError(null);
    if (!mayScan()) {
      stopCamera();
      setLimitReached(true);
      return;
    }
    setLimitReached(false);
    cameraSessionRef.current += 1;
    const session = cameraSessionRef.current;
    setStatus('starting');
    frameErrorsRef.current = 0;

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('idle');
      setError(SCAN_COPY.cameraUnsupported);
      return;
    }

    try {
      // Warm the decoder before the camera opens: on the WASM path the engine
      // still has to be fetched and instantiated, and doing that afterwards
      // drops the first frames on the floor.
      await ensureEngine();
      if (disposedRef.current || session !== cameraSessionRef.current) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingRef.current },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      const video = videoRef.current;
      if (disposedRef.current || session !== cameraSessionRef.current || !video) {
        for (const track of stream.getTracks()) track.stop();
        if (!disposedRef.current && session === cameraSessionRef.current && !video) {
          setStatus('idle');
          setError(SCAN_COPY.previewFailed);
        }
        return;
      }

      streamRef.current = stream;
      video.srcObject = stream;
      await video.play();

      if (disposedRef.current || session !== cameraSessionRef.current) {
        stopStream();
        return;
      }

      const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.() as unknown as
        (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      setTorchAvailable(Boolean(capabilities?.torch));
      setTorchOn(false);

      grabberRef.current ??= new FrameGrabber();
      runningRef.current = true;
      nextRunRef.current = 0;
      setStatus('scanning');
      scheduleFrame();
    } catch (caught) {
      if (disposedRef.current || session !== cameraSessionRef.current) return;
      haltLoop();
      stopStream();
      setStatus('idle');
      setError(cameraErrorMessage(caught, shellVersionFromUserAgent(navigator.userAgent)));
    }
  }

  function flipCamera() {
    facingRef.current = facingRef.current === 'environment' ? 'user' : 'environment';
    stopCamera();
    void startCamera();
  }

  function rescan() {
    setHit(null);
    setChoices(null);
    cooldownRef.current = performance.now() + RESCAN_COOLDOWN_MS;
    void startCamera();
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

  async function processFile(file: File) {
    if (busy) return;
    if (!file.type.startsWith('image/')) {
      setError(SCAN_COPY.notAnImage);
      return;
    }
    if (file.size > SCAN_MAX_UPLOAD_BYTES) {
      setError(SCAN_COPY.imageTooLarge);
      return;
    }
    if (!mayScan()) {
      stopCamera();
      setLimitReached(true);
      return;
    }

    setError(null);
    setChoices(null);
    setBusy(true);
    stopCamera();

    try {
      const engine = await ensureEngine();
      const frame = await imageDataFromFile(file);
      frameSizeRef.current = { width: frame.width, height: frame.height };
      const codes = await engine.detect(frame, { union: true });
      const pick = largestCode(codes);
      if (!pick) {
        setError(SCAN_COPY.noCodeInImage);
        return;
      }
      if (codes.length > 1) {
        setChoices(codes);
        return;
      }
      accept(pick);
    } catch {
      setError(SCAN_COPY.imageFailed);
    } finally {
      setBusy(false);
    }
  }
  processFileRef.current = processFile;

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Clear it so picking the same file twice still fires a change event.
    event.target.value = '';
    if (!file) return;
    await processFile(file);
  }

  /** A tap picks the box under the finger, which is how several codes are told apart. */
  function handleOverlayClick(event: MouseEvent<HTMLCanvasElement>) {
    const context = currentTransform();
    const overlay = overlayRef.current;
    if (!context || !overlay || codesRef.current.length === 0) return;

    const rect = overlay.getBoundingClientRect();
    const point = displayToFrame(
      context.transform,
      event.clientX - rect.left,
      event.clientY - rect.top
    );
    const picked = codeAtPoint(codesRef.current, point.x, point.y);
    if (picked) accept(picked);
  }

  const scanning = status === 'scanning';

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-10 pb-28 sm:pt-16 sm:pb-32">
      <p className="sr-only" role="status" aria-live="polite">
        {classification
          ? SCAN_COPY.announced.replace('{kind}', scanKindLabel(classification.kind))
          : ''}
      </p>

      <header data-visual="title" className="flex flex-col items-center gap-3 text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>{SCAN_COPY.title}</SectionTitleHighlight>
        </SectionTitle>
      </header>

      {limitReached && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {user ? (
            <>
              {SCAN_COPY.limitMember}{' '}
              <Link href="/pricing" className="underline underline-offset-4">
                {SCAN_COPY.limitUpgrade}
              </Link>{' '}
              {SCAN_COPY.limitContinue}
            </>
          ) : (
            <>
              {SCAN_COPY.limitGuest}{' '}
              <Link href="/auth/login?redirect=/scan" className="underline underline-offset-4">
                {SCAN_COPY.limitSignIn}
              </Link>{' '}
              {SCAN_COPY.limitUse}{' '}
              <Link href="/pricing" className="underline underline-offset-4">
                {SCAN_COPY.limitPlans}
              </Link>
              .
            </>
          )}
        </p>
      )}

      <div className={cn('flex flex-col gap-4', hit && 'hidden')}>
        <Card data-visual="card">
          <CardContent className="flex flex-col gap-4">
            <div
              data-visual="viewfinder"
              className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-border/60 bg-black/90 sm:aspect-video"
            >
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={cn('size-full object-cover', scanning ? 'opacity-100' : 'opacity-0')}
              />
              <canvas
                ref={overlayRef}
                onClick={handleOverlayClick}
                className={cn(
                  'absolute inset-0 size-full',
                  scanning ? 'cursor-crosshair' : 'hidden'
                )}
              />

              {!scanning && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
                  <ScanBarcode className="size-12 text-white/80" />
                  <HeroCtaButton
                    data-visual="start"
                    type="button"
                    onClick={() => void startCamera()}
                    isLoading={status === 'starting'}
                    disabled={busy}
                  >
                    {status === 'starting' ? <Loader2 className="animate-spin" /> : <Camera />}
                    {status === 'starting' ? SCAN_COPY.starting : SCAN_COPY.start}
                  </HeroCtaButton>
                </div>
              )}

              {scanning && (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-6 rounded-2xl border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.18)]"
                  />
                  <div className="absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-2 bg-linear-to-t from-black/75 to-transparent p-3">
                    <p className="text-xs text-white/80" aria-live="polite">
                      {SCAN_COPY.scanningHint}
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon-sm"
                        aria-label={SCAN_COPY.flipCamera}
                        onClick={flipCamera}
                      >
                        <RefreshCw />
                      </Button>
                      {torchAvailable && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="icon-sm"
                          aria-label={torchOn ? SCAN_COPY.torchOff : SCAN_COPY.torchOn}
                          onClick={() => void toggleTorch()}
                        >
                          {torchOn ? <FlashlightOff /> : <Flashlight />}
                        </Button>
                      )}
                      <Button type="button" variant="secondary" size="sm" onClick={stopCamera}>
                        <Square className="size-3.5" />
                        {SCAN_COPY.stop}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {error && (
              <p
                data-visual="notice"
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {error}
              </p>
            )}

            {choices && choices.length > 1 && (
              <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/30 p-3">
                <p className="text-sm font-medium">{SCAN_COPY.chooseCode}</p>
                <div className="flex flex-col gap-2">
                  {choices.map((choice, index) => (
                    <Button
                      key={`${choice.format}-${index}-${choice.rawValue.slice(0, 24)}`}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-auto min-h-10 justify-between gap-3 py-2 text-start"
                      onClick={() => {
                        setChoices(null);
                        accept(choice);
                      }}
                    >
                      <span dir="auto" className="min-w-0 truncate font-mono text-xs">
                        {truncateForDisplay(choice.rawValue)}
                      </span>
                      <span dir="ltr" className="shrink-0 text-[11px] text-muted-foreground">
                        {scanFormatLabel(choice.format)}
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div
              data-visual="upload"
              className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/70 p-4 text-center"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const dropped = event.dataTransfer.files?.[0];
                if (dropped) void processFileRef.current(dropped);
              }}
            >
              <p data-visual="upload-hint" className="text-xs text-muted-foreground">
                {SCAN_COPY.uploadHint}
              </p>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="sr-only"
                tabIndex={-1}
                aria-label={SCAN_COPY.uploadAria}
                onChange={(event) => void handleFile(event)}
              />
              <Button
                data-visual="upload-button"
                type="button"
                variant="outline"
                disabled={busy || status === 'starting'}
                onClick={() => fileRef.current?.click()}
              >
                {busy ? <Loader2 className="animate-spin" /> : <Upload />}
                {busy ? SCAN_COPY.reading : SCAN_COPY.upload}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {hit && classification && (
        <ScanResultCard
          classification={classification}
          formatLabel={formatLabel}
          certificate={certificate}
          onRescan={rescan}
        />
      )}

      <ScanHistory
        signedIn={user !== null}
        userId={userId}
        loading={sessionLoading}
        reloadToken={historyToken}
      />
    </div>
  );
}
