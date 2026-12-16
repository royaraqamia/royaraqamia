'use client';

import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { Mic, Paperclip, Play, Plus, X } from 'lucide-react';

import { fileViewerKind } from '@/shared/contracts/file-viewer';
import type { ChatAttachmentInput, ChatLocationInput } from '@/shared/contracts/chat';
import { CHAT_COMPOSE_ATTACHMENTS_COPY } from './chat-compose-attachments-copy';

/**
 * The three doors are a second boundary, like the staged previews above: the
 * list that mounts this composer draws a phone full of text, and the viewfinder
 * (and its camera icon, dialog and canvas code) must not be in that first
 * paint. Each chunk is fetched on the tap that opens it, and stays mounted
 * after the first open so its close animation can run.
 */
const ChatAttachSheet = lazy(() =>
  import('./chat-attach-sheet').then((module) => ({ default: module.ChatAttachSheet }))
);
const ChatCameraCapture = lazy(() =>
  import('./chat-camera-capture').then((module) => ({ default: module.ChatCameraCapture }))
);
const ChatLocationDialog = lazy(() =>
  import('./chat-location-dialog').then((module) => ({ default: module.ChatLocationDialog }))
);

/**
 * The words the composer's attachment doors draw (ADR-0267). They live here,
 * in the reference component of the copy source, and travel to the sheet, the
 * camera and the location dialog as props: neither of those files words a
 * label, so the two clients cannot name a door differently.
 */
const ATTACHMENT_LABELS = {
  sheet: {
    title: CHAT_COMPOSE_ATTACHMENTS_COPY.attach,
    camera: CHAT_COMPOSE_ATTACHMENTS_COPY.camera,
    files: CHAT_COMPOSE_ATTACHMENTS_COPY.photosAndFiles,
    location: CHAT_COMPOSE_ATTACHMENTS_COPY.location,
  },
  camera: {
    title: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraTitle,
    capture: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraCapture,
    close: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraClose,
    flip: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraFlip,
    flashOn: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraFlashOn,
    flashOff: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraFlashOff,
    starting: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraStarting,
    denied: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraDenied,
    unavailable: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraUnavailable,
    failed: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraFailed,
    retry: CHAT_COMPOSE_ATTACHMENTS_COPY.cameraRetry,
  },
  location: {
    title: CHAT_COMPOSE_ATTACHMENTS_COPY.locationTitle,
    locating: CHAT_COMPOSE_ATTACHMENTS_COPY.locationLocating,
    send: CHAT_COMPOSE_ATTACHMENTS_COPY.locationSend,
    sending: CHAT_COMPOSE_ATTACHMENTS_COPY.locationSending,
    accuracy: CHAT_COMPOSE_ATTACHMENTS_COPY.locationAccuracy,
    denied: CHAT_COMPOSE_ATTACHMENTS_COPY.locationDenied,
    unavailable: CHAT_COMPOSE_ATTACHMENTS_COPY.locationUnavailable,
    timeout: CHAT_COMPOSE_ATTACHMENTS_COPY.locationTimeout,
    retry: CHAT_COMPOSE_ATTACHMENTS_COPY.locationRetry,
    cancel: CHAT_COMPOSE_ATTACHMENTS_COPY.locationCancel,
    preview: CHAT_COMPOSE_ATTACHMENTS_COPY.locationPreview,
  },
} as const;

/**
 * Previews and the viewer are a second boundary: the assistant panel warms
 * this control up on other routes, and a draft with no files must not pay for
 * waveforms, the viewer loader or the object-URL lifetime code.
 */
const StagedAttachmentList = lazy(() =>
  import('./chat-staged-previews').then((module) => ({ default: module.StagedAttachmentList }))
);

/**
 * The composer's attachment control (ADR-0127, #933).
 *
 * Two pieces that belong to one thing: the staged files above the field, and the
 * paperclip inside it. They live together because they share the words — the
 * paperclip's name and a tile's removal label come from
 * `shared/copy/chat-compose-attachments.json`, the same source that generates
 * the app's `ChatComposeAttachmentsCopy`, so the app's control cannot be worded
 * differently from the site's.
 */
export function ChatStagedFiles({
  files,
  uploaded = [],
  onRemoveFile,
  onRemoveUploaded,
}: {
  files: File[];
  /** Already in the bucket: a draft restored from the server, or this pick's upload. */
  uploaded?: ChatAttachmentInput[];
  onRemoveFile: (index: number) => void;
  onRemoveUploaded?: (index: number) => void;
}) {
  if (files.length === 0 && uploaded.length === 0) return null;

  return (
    <Suspense fallback={null}>
      <StagedAttachmentList
        files={files}
        uploaded={uploaded}
        onRemoveFile={onRemoveFile}
        onRemoveUploaded={onRemoveUploaded}
        icon={(file) => fileGlyph(file.type, file.name)}
        uploadedIcon={(attachment) => fileGlyph(attachment.mimeType, attachment.fileName)}
        removeIcon={<X size={11} />}
        removeLabel={(name) => CHAT_COMPOSE_ATTACHMENTS_COPY.removeFile.replace('{name}', name)}
      />
    </Suspense>
  );
}

/** The glyph a staged tile carries, whether its bytes are here or in the bucket. */
function fileGlyph(mimeType: string, fileName: string): ReactNode {
  const kind = fileViewerKind(mimeType, fileName);
  if (kind === 'audio') return <Mic size={13} aria-hidden />;
  if (kind === 'video') return <Play size={12} aria-hidden fill="currentColor" />;
  return <Paperclip size={18} aria-hidden />;
}

/**
 * The paperclip and the doors it opens (ADR-0267): the camera, the phone's
 * picker and the member's location. It is placed inside the field by its
 * caller, which is why the position is a class rather than this component's
 * layout.
 */
export function ChatAttachButton({
  onAddFiles,
  onSendLocation,
  conversationId,
  resolveConversationId,
  disabled,
  className,
}: {
  onAddFiles: (files: File[]) => void;
  /** A shared point, when the surface can send one; the assistant mints its hidden thread here. */
  onSendLocation?: (location: ChatLocationInput) => Promise<boolean> | boolean;
  /** The map preview's conversation; absent until the caller mints one. */
  conversationId?: string;
  /** Mints the hidden thread when a location is picked before the first message. */
  resolveConversationId?: () => Promise<string | null>;
  disabled: boolean;
  className?: string;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraMounted, setCameraMounted] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [locationMounted, setLocationMounted] = useState(false);
  const [locationConversationId, setLocationConversationId] = useState<string | null>(null);
  const canShareLocation = Boolean(onSendLocation && (conversationId || resolveConversationId));

  async function openLocation() {
    setSheetOpen(false);
    const id = conversationId ?? locationConversationId ?? (await resolveConversationId?.());
    if (!id) return;
    setLocationConversationId(id);
    setLocationMounted(true);
    setLocationOpen(true);
  }

  function pickFiles() {
    // The click has to stay inside the member's gesture: a sheet that closes
    // first and asks later is a picker the browser may refuse to open.
    fileInputRef.current?.click();
    setSheetOpen(false);
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          onAddFiles(Array.from(event.target.files ?? []));
          // Reset so picking the same file twice still fires a change.
          event.target.value = '';
        }}
      />
      <button
        type="button"
        aria-label={CHAT_COMPOSE_ATTACHMENTS_COPY.attach}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          setSheetMounted(true);
          setSheetOpen(true);
        }}
        className={className}
      >
        <Plus size={18} />
      </button>

      {sheetMounted ? (
        <Suspense fallback={null}>
          <ChatAttachSheet
            open={sheetOpen}
            onOpenChange={setSheetOpen}
            labels={ATTACHMENT_LABELS.sheet}
            onCamera={() => {
              setSheetOpen(false);
              setCameraMounted(true);
              setCameraOpen(true);
            }}
            onFiles={pickFiles}
            onLocation={canShareLocation ? () => void openLocation() : undefined}
          />
        </Suspense>
      ) : null}

      {cameraMounted ? (
        <Suspense fallback={null}>
          <ChatCameraCapture
            open={cameraOpen}
            onOpenChange={setCameraOpen}
            labels={ATTACHMENT_LABELS.camera}
            onCapture={(file) => onAddFiles([file])}
          />
        </Suspense>
      ) : null}

      {canShareLocation && locationConversationId && onSendLocation && locationMounted ? (
        <Suspense fallback={null}>
          <ChatLocationDialog
            open={locationOpen}
            onOpenChange={setLocationOpen}
            conversationId={locationConversationId}
            labels={ATTACHMENT_LABELS.location}
            onSend={onSendLocation}
          />
        </Suspense>
      ) : null}
    </>
  );
}
