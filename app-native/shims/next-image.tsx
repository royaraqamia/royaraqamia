/**
 * `next/image` for the app target (#2504).
 *
 * The site's `Image` hands optimisation to Next's server, which the bundled
 * document does not have. The app target already addresses the live origin
 * (`__NATIVE_SITE_ORIGIN__`), so a relative `src` keeps working as a plain
 * request — the image is the one asset that was never in the APK.
 *
 * The props a call site relies on are kept: `fill` places the image inside a
 * positioned parent, `sizes` and `alt` reach the element, and the priority hint
 * becomes a real `fetchPriority`.
 */

import { forwardRef, type CSSProperties, type ImgHTMLAttributes } from 'react';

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
    quality: _quality,
    placeholder: _placeholder,
    blurDataURL: _blurDataURL,
    loader: _loader,
    unoptimized: _unoptimized,
    style,
    ...rest
  },
  ref
) {
  const fillStyle: CSSProperties = fill
    ? { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }
    : {};

  return (
    <img
      {...rest}
      ref={ref}
      src={src}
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
