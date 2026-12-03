import type { RgbaImage } from './types.js';

export interface DecodedBrowserImage {
  readonly image: RgbaImage;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
}

/**
 * Decode an uploaded browser image File/Blob (PNG, JPEG, WebP, or HEIC on Safari)
 * into an RgbaImage downscaled so the long side is at most `maxLongSide` pixels (spec: 2000).
 * Images never leave the browser.
 */
export async function decodeImageFileInBrowser(
  file: Blob,
  maxLongSide = 2000,
): Promise<DecodedBrowserImage> {
  if (typeof document === 'undefined') {
    throw new Error('decodeImageFileInBrowser requires a browser DOM environment');
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Could not decode image. Use PNG, JPEG, WebP (or HEIC in Safari).'));
      el.src = url;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    if (naturalWidth <= 0 || naturalHeight <= 0) {
      throw new Error('Decoded image has zero dimensions');
    }

    const longSide = Math.max(naturalWidth, naturalHeight);
    const scale = longSide > maxLongSide ? maxLongSide / longSide : 1;
    const outW = Math.max(1, Math.round(naturalWidth * scale));
    const outH = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context for image decode');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);
    const imgData = ctx.getImageData(0, 0, outW, outH);

    return {
      image: {
        width: imgData.width,
        height: imgData.height,
        data: imgData.data,
      },
      naturalWidth,
      naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Convert an RgbaImage into an HTMLCanvasElement suitable for fast Canvas2D underlay drawing.
 */
export function rgbaImageToCanvas(image: RgbaImage): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const copy = new Uint8ClampedArray(image.data.length);
    copy.set(image.data);
    ctx.putImageData(new ImageData(copy, image.width, image.height), 0, 0);
  }
  return canvas;
}
