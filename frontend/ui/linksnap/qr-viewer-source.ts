import type { GeneratedFileSource } from '@/frontend/ui/viewer/generated-file-viewer';

/** Only a PNG the generator made itself may enter the image renderer. */
const GENERATED_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * A LinkSnap QR is generated in the page, never uploaded. It is rasterised from
 * its own data URL and named with a PNG extension, so the SVG document the
 * dialog also exports never takes the image path (issue #1852, ADR-0246).
 * Anything else — an SVG data URL included — is refused rather than guessed at.
 */
export function qrViewerSource(code: string, dataUrl: string): GeneratedFileSource | null {
  if (!GENERATED_PNG.test(dataUrl)) return null;
  return {
    id: `linksnap-qr:${code}`,
    fileName: `linksnap-${code}.png`,
    mimeType: 'image/png',
    url: dataUrl,
  };
}
