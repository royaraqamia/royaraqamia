'use client';

import { useEffect, useReducer, memo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import { getShortLinkUrl } from '@/frontend/shared/linksnap/get-short-link-url';
import { cn } from '@/frontend/shared/cn';
import { LoaderCircle, CircleAlert, RotateCcw, QrCode } from 'lucide-react';
import { logger } from '@/frontend/shared/logger';
import { hslToHex } from '@/frontend/shared/hsl-to-hex';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import { useGeneratedFileViewer } from '@/frontend/ui/viewer/generated-file-viewer';
import { LINK_QR_MODAL_COPY } from './link-qr-modal-copy';
import { linkQrInitialState, linkQrReducer } from '@/frontend/ui/linksnap/link-qr-modal.reducer';
import { qrViewerSource } from './qr-viewer-source';

interface LinkQrModalProps {
  code: string;
  baseUrl: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const LinkQrModal = memo(function LinkQrModal({
  code,
  baseUrl,
  open,
  onOpenChange,
}: LinkQrModalProps) {
  const [state, dispatch] = useReducer(linkQrReducer, undefined, linkQrInitialState);
  const { open: openViewer, viewer } = useGeneratedFileViewer();
  const { svg, error, generationKey } = state;

  const shortUrl = getShortLinkUrl(baseUrl, code);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    dispatch({ type: 'generationStarted' });

    const style = getComputedStyle(document.documentElement);
    const dark = hslToHex(style.getPropertyValue('--foreground').trim());
    const light = hslToHex(style.getPropertyValue('--background').trim());

    import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toString(shortUrl, {
          type: 'svg',
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: dark ?? '#000000', light: light ?? '#ffffff' },
        })
      )
      .then((value) => {
        if (!cancelled) dispatch({ type: 'generated', svg: value });
      })
      .catch((err: unknown) => {
        logger.error('QR generation failed', { error: String(err) });
        if (!cancelled) dispatch({ type: 'generationFailed' });
      });

    return () => {
      cancelled = true;
    };
  }, [open, shortUrl, generationKey]);

  /**
   * The QR is rasterised from the link it was made for, then opened in the same
   * reader at a size a camera can scan. Its SVG export stays an explicit
   * download: an SVG is a document and must never take the image path.
   */
  async function openInViewer() {
    try {
      const style = getComputedStyle(document.documentElement);
      const dark = hslToHex(style.getPropertyValue('--foreground').trim());
      const light = hslToHex(style.getPropertyValue('--background').trim());
      const { default: QRCode } = await import('qrcode');
      const dataUrl = await QRCode.toDataURL(shortUrl, {
        width: 480,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: dark ?? '#000000', light: light ?? '#ffffff' },
      });
      const source = qrViewerSource(code, dataUrl);
      if (source) openViewer(source);
    } catch (err: unknown) {
      logger.error('QR preview failed', { error: String(err) });
    }
  }

  const handleDownload = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `linksnap-${code}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        {open && (
          <DialogContent
            data-visual="link-qr-dialog"
            className="sm:max-w-105 p-6 gap-6 rounded-3xl border border-border/80 bg-background shadow-2xl"
          >
            <DialogHeader data-visual="link-qr-header" className="space-y-3 text-right">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary border border-primary/15 shadow-xs">
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <DialogTitle
                    data-visual="link-qr-title"
                    className="text-lg font-bold tracking-tight text-foreground"
                  >
                    {LINK_QR_MODAL_COPY.title}
                  </DialogTitle>
                  <DialogDescription
                    data-visual="link-qr-description"
                    className="text-xs text-muted-foreground mt-0.5"
                  >
                    {LINK_QR_MODAL_COPY.description}
                  </DialogDescription>
                </div>
              </div>

              <div
                data-visual="link-qr-url-line"
                className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/40 px-3.5 py-2.5 text-xs"
              >
                <span
                  data-visual="link-qr-url-label"
                  className="text-muted-foreground shrink-0 font-medium"
                >
                  {LINK_QR_MODAL_COPY.urlLabel}
                </span>
                <span
                  data-visual="link-qr-url"
                  dir="ltr"
                  className="font-mono text-xs font-bold text-foreground truncate max-w-60 text-left select-all hover:text-primary transition-colors"
                  title={shortUrl}
                >
                  {shortUrl}
                </span>
              </div>
            </DialogHeader>

            <div className="flex flex-col items-center justify-center w-full">
              <div className="relative group w-full flex flex-col items-center justify-center min-h-70 rounded-2xl border border-border/60 bg-linear-to-b from-muted/20 via-muted/40 to-muted/20 p-6 transition-safe duration-300">
                {svg ? (
                  <div className="flex flex-col items-center gap-5 w-full animate-in fade-in-50 zoom-in-95 duration-200">
                    <div
                      className="rounded-2xl border border-border/80 bg-background p-4 shadow-sm transition-safe duration-300 group-hover:scale-[1.01] group-hover:shadow-md [&>svg]:w-48 [&>svg]:h-48 [&>svg]:max-w-full [&>svg]:rounded-lg"
                      dangerouslySetInnerHTML={{ __html: svg }}
                    />
                  </div>
                ) : error ? (
                  <div className="flex flex-col items-center justify-center w-full text-center gap-3 p-4 animate-in fade-in-50 duration-200">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive border border-destructive/20">
                      <CircleAlert className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-destructive">
                        {LINK_QR_MODAL_COPY.errorTitle}
                      </p>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        {LINK_QR_MODAL_COPY.errorBody}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'regenerationRequested' })}
                      className={cn(
                        'mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium',
                        'bg-background text-foreground hover:bg-accent border border-border shadow-2xs',
                        'transition-safe duration-200 active:scale-[0.98] cursor-pointer',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
                      )}
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{LINK_QR_MODAL_COPY.retry}</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 py-10 animate-in fade-in-50 duration-200">
                    <div className="relative flex items-center justify-center">
                      <LoaderCircle
                        className="relative size-6 animate-spin text-primary"
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-xs font-medium text-muted-foreground">
                      {LINK_QR_MODAL_COPY.loading}
                    </p>
                  </div>
                )}
                {svg && (
                  <button
                    type="button"
                    onClick={() => void openInViewer()}
                    aria-label={`${FILE_VIEWER_INLINE_COPY.open} ${LINK_QR_MODAL_COPY.title}`}
                    className="absolute inset-0 z-10 cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                  />
                )}
              </div>
            </div>

            <DialogActions onCancel={() => onOpenChange(false)} className="pt-0">
              {svg && (
                <HeroCtaButton
                  type="button"
                  onClick={handleDownload}
                  className="w-full sm:w-auto"
                  aria-label="تحميل الرَّمز بصيغة SVG"
                >
                  <span>تحميل الرَّمز (SVG)</span>
                </HeroCtaButton>
              )}
            </DialogActions>
          </DialogContent>
        )}
      </Dialog>
      {viewer}
    </>
  );
});
