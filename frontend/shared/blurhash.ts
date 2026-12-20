/**
 * A small BlurHash decoder (https://blurha.sh) for picture placeholders.
 *
 * The hash stays in the API/viewer item rather than bytes in a database; the
 * decoder turns it into a tiny RGBA buffer that the image renderer draws behind
 * the real picture. Invalid or truncated hashes return null so a placeholder
 * can never break the viewer.
 */
const ASH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_`{|}~';
const BASE83 = new Map<string, number>(Array.from(ASH, (char, index) => [char, index]));

function decode83(value: string): number {
  let result = 0;
  for (const char of value) {
    const digit = BASE83.get(char);
    if (digit === undefined) return Number.NaN;
    result = result * 83 + digit;
  }
  return result;
}

function srgbToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function linearToSrgb(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  const channel =
    clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(channel * 255);
}

function signPow(value: number, exponent: number): number {
  return Math.sign(value) * Math.pow(Math.abs(value), exponent);
}

function decodeDc(value: number): [number, number, number] {
  return [
    srgbToLinear((value >> 16) & 255),
    srgbToLinear((value >> 8) & 255),
    srgbToLinear(value & 255),
  ];
}

function decodeAc(value: number, maximumValue: number): [number, number, number] {
  const quantR = Math.floor(value / (19 * 19));
  const quantG = Math.floor(value / 19) % 19;
  const quantB = value % 19;
  return [
    signPow((quantR - 9) / 9, 2) * maximumValue,
    signPow((quantG - 9) / 9, 2) * maximumValue,
    signPow((quantB - 9) / 9, 2) * maximumValue,
  ];
}

/**
 * Decode `hash` into RGBA pixels of `width` × `height`. The renderer asks for
 * a tiny buffer (32 px or so) and stretches it, which is why a blurhash is so
 * cheap to show before the real image lands.
 */
export function decodeBlurhash(
  hash: string,
  width: number,
  height: number
): Uint8ClampedArray<ArrayBuffer> | null {
  if (!hash || hash.length < 6 || width <= 0 || height <= 0) return null;
  const sizeFlag = decode83(hash[0]!);
  if (!Number.isFinite(sizeFlag)) return null;
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (hash.length !== 4 + 2 * numX * numY) return null;

  const maximumValue = (decode83(hash[1]!) + 1) / 166;
  if (!Number.isFinite(maximumValue)) return null;

  const colors: Array<[number, number, number]> = [];
  for (let index = 0; index < numX * numY; index += 1) {
    if (index === 0) {
      const value = decode83(hash.slice(2, 6));
      if (!Number.isFinite(value)) return null;
      colors.push(decodeDc(value));
    } else {
      const value = decode83(hash.slice(4 + index * 2, 6 + index * 2));
      if (!Number.isFinite(value)) return null;
      colors.push(decodeAc(value, maximumValue));
    }
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < numY; j += 1) {
        const basisY = Math.cos((Math.PI * y * j) / height);
        for (let i = 0; i < numX; i += 1) {
          const basis = Math.cos((Math.PI * x * i) / width) * basisY;
          const color = colors[i + j * numX]!;
          r += color[0] * basis;
          g += color[1] * basis;
          b += color[2] * basis;
        }
      }
      const offset = (y * width + x) * 4;
      pixels[offset] = linearToSrgb(r);
      pixels[offset + 1] = linearToSrgb(g);
      pixels[offset + 2] = linearToSrgb(b);
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}
