# A video attachment is read as frames and speech

**Status:** accepted 2026-12-24. Amends
[ADR-0127](0127-a-voice-note-is-the-same-in-every-thread.md),
[ADR-0139](0139-an-image-is-a-prompt-so-the-page-bounds-it.md) and
[ADR-0140](0140-a-document-is-read-by-the-turn-once.md). Closes #2793.

## Context

The assistant could read voice notes, general audio, images, text files and
documents, but a `video/*` attachment matched none of those branches in
`readAttachments` and was refused with the generic «لا أستطيع قراءة هذا النوع من
الملفَّات» sentence before the model was called. The provider's chat content
takes text and image parts, never a video file, and a video is too large and
too slow to forward whole inside one turn. Pending and draft attachment opening
in the viewer is a separate path and stays unchanged.

## Decision

1. **A bounded reader opens the video on the origin.** The deployment's image
   already carries `ffmpeg` and `ffprobe` for the motion renderer (ADR-0302,
   ADR-0306), so `backend/services/chat/video-reader.ts` uses them for the one
   turn that attached the file. Nothing is queued, stored or sent to another
   service; the file stays the member's attachment in the thread.
2. **Frames and the audio track become ordinary content parts.** Up to three
   evenly spaced JPEG frames are scaled to the image long-side cap and added as
   `image_url` parts, with a label text part ahead of them so an image-only turn
   still carries words beside its pictures (ADR-0139). When the container has an
   audio stream, ffmpeg extracts it as a 16 kHz mono WAV and the existing speech
   chain transcribes it (ADR-0302, ADR-0303, ADR-0306) into one
   «صوت الفيديو» text part. A video with no audio track is frames alone; a
   failed transcript keeps the frames and adds an honest note that the audio
   could not be read.
3. **One explicit cap set bounds every read.** The reader refuses before
   extraction outside 25 MB (`CHAT_VIDEO_MAX_BYTES`), two minutes
   (`CHAT_VIDEO_MAX_MS`), three frames (`CHAT_VIDEO_FRAMES_MAX`) or the whole
   read's 20-second wall clock (`CHAT_VIDEO_READ_TIMEOUT_MS`), and any
   `ffmpeg`/`ffprobe` failure or unsupported codec/container is refused with the
   existing unreadable-file sentence (`FAILURE_SENTENCES.unreadableFile`). No
   empty prompt, placeholder frame or guessed transcript reaches the model. The
   supported containers are the same three the viewer draws: `video/mp4`,
   `video/webm` and `video/ogg`.
4. **The model is told what it received.** A system note says the video file
   was not watched whole: it received sampled frames and a possibly imperfect
   automatic transcript, so it must not claim to have seen or heard what the
   parts do not contain. Like an image or a document reading (ADR-0139,
   ADR-0140), the derived frames and transcript live only in that turn's prompt
   and are not stored on the message body or attachment row.
5. **No screen, schema or migration change.** The composer and thread draw the
   existing video attachment as before; the turn's attachment input already
   accepts `video/*` under the 25 MB per-file ceiling. The refusal copy and
   failure-code classification stay as they are.

## Consequences

- A two-minute video costs at most three image parts and one speech transcript
  per turn, inside the same 55-second turn clock as every other file; a video
  longer than the cap gets an honest refusal without provider calls.
- Three frames cannot show a fast or subtle action, and a silent audio failure
  leaves only the picture; the system note makes that limit explicit to the
  model rather than letting it pretend to have watched the whole clip.
- The reader holds one upload in a temporary directory while ffmpeg and
  ffprobe run, bounded by the byte cap and removed on every exit path.
- The origin image must keep `ffmpeg` (with `ffprobe`) installed, which it
  already does for the motion renderer.

## Alternatives considered

- **Send the video bytes to a multimodal provider.** The chat provider takes
  image parts, the upload is up to 25 MB and the free-tier call would be a new
  bill or an opaque provider refusal; sampled frames ride the existing image
  part and the existing speech credentials.
- **Store extracted frames or a transcript on the attachment.** Searchable and
  re-answerable, but it is a second copy of the member's media plus a migration
  and cleanup job; the image and document readings already die with their turn.
- **OCR or speech recognition on the origin.** No local ASR model or GPU is on
  the origin; the speech chain is already configured and capped.
- **Refuse every video.** Leaves the paperclip accepting the file and answers
  it with the same generic sentence a ZIP gets, which is the gap this closes.
