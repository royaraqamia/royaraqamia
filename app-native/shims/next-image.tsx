/**
 * `next/image` for the app target (#2504).
 *
 * The site's `Image` hands optimisation to Next's server, which the bundled
 * document does not have. The app target already addresses the live origin
 * (`__NATIVE_SITE_ORIGIN__`), so a loader's root-relative result is sent there
 * instead of to `https://localhost`, where no optimizer exists. The loader is
 * the site's own (`BoundedImage`), so a member avatar asks the same optimizer
 * for the same URL on both clients — direct third-party hosts that are blocked
 * on a phone network stay reachable. Unoptimized and loader-less images keep
 * their raw `src`, exactly as Next renders them.
 *
 * The props a call site relies on are kept: `fill` places the image inside a
 * positioned parent, `sizes` and `alt` reach the element, and the priority hint
 * becomes a real `fetchPriority`.
 */

import { forwardRef, type CSSProperties, type ImgHTMLAttributes } from 'react';

import { transportUrl } from '@/frontend/transport/transport-url';

type ImageLoader = (args: { src: string; width: number; quality?: number }) => string;

export interface NativeImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
  alt: string;
  width?: number | string;
  height?: number | string;
  fill?: boolean;
  sizes?: string;
  priority?: boolean;
  quality?: number;
  placeholder?: string;
  blurDataURL?: string;
  loader?: unknown;
  unoptimized?: boolean;
  style?: CSSProperties;
}

export const Image = forwardRef<HTMLImageElement, NativeImageProps>(function Image(
  {
    src,
    alt,
    width,
    height,
    fill,
    sizes,
    priority,
    quality,
    placeholder: _placeholder,
    blurDataURL: _blurDataURL,
    loader,
    unoptimized,
    style,
    ...rest
  },
  ref
) {
  const fillStyle: CSSProperties = fill
    ? { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }
    : {};
  const numericWidth =
    typeof width === 'number' && Number.isFinite(width) && width > 0 ? Math.round(width) : 640;
  let resolved = src;
  if (!unoptimized && typeof loader === 'function') {
    const loaded = (loader as ImageLoader)({ src, width: numericWidth, quality });
    if (typeof loaded === 'string') resolved = transportUrl(loaded);
  }

  return (
    <img
      {...rest}
      ref={ref}
      src={resolved}
      alt={alt}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      sizes={sizes}
      fetchPriority={priority ? 'high' : undefined}
      loading={priority ? 'eager' : 'lazy'}
      style={{ ...fillStyle, ...style }}
    />
  );
});

export default Image;
