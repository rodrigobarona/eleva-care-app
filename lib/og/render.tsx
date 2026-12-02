import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import 'server-only';
import sharp from 'sharp';

import { OG_FONTS, OG_FORMATS, type OgFormat } from './brand';

/**
 * Server side of the share images: fonts, photos and the final JPEG.
 *
 * Images are JPEG, not next/og's PNG: a photo card is ~100 KB as JPEG versus
 * ~1 MB as PNG, and WhatsApp (the main way links travel in Portugal and
 * Brazil) drops previews whose image is too heavy.
 */

type Font = {
  name: string;
  data: Buffer;
  weight: 400 | 500 | 600 | 700;
  style: 'normal' | 'italic';
};

const FONT_DIR = join(process.cwd(), 'assets/og-fonts');

const FONT_FILES: Array<Omit<Font, 'data'> & { file: string }> = [
  { name: OG_FONTS.serif, file: 'lora-latin-500-normal.woff', weight: 500, style: 'normal' },
  { name: OG_FONTS.serif, file: 'lora-latin-600-normal.woff', weight: 600, style: 'normal' },
  { name: OG_FONTS.serif, file: 'lora-latin-500-italic.woff', weight: 500, style: 'italic' },
  { name: OG_FONTS.sans, file: 'dm-sans-latin-400-normal.woff', weight: 400, style: 'normal' },
  { name: OG_FONTS.sans, file: 'dm-sans-latin-500-normal.woff', weight: 500, style: 'normal' },
  { name: OG_FONTS.sans, file: 'dm-sans-latin-700-normal.woff', weight: 700, style: 'normal' },
  {
    name: OG_FONTS.mono,
    file: 'ibm-plex-mono-latin-500-normal.woff',
    weight: 500,
    style: 'normal',
  },
];

let fontsPromise: Promise<Font[]> | undefined;

/** Brand fonts, read once per server instance. */
function loadFonts(): Promise<Font[]> {
  fontsPromise ??= Promise.all(
    FONT_FILES.map(async ({ file, ...font }) => ({
      ...font,
      data: await readFile(join(FONT_DIR, file)),
    })),
  ).catch((error) => {
    fontsPromise = undefined; // retry on the next request
    throw error;
  });
  return fontsPromise;
}

/** Hosts expert photos come from (Vercel Blob uploads and Clerk avatars). */
const PHOTO_HOSTS = [
  /\.public\.blob\.vercel-storage\.com$/,
  /^img\.clerk\.com$/,
  /^images\.clerk\.dev$/,
];

function isAllowedPhotoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && PHOTO_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

async function toJpegDataUri(input: Buffer, width: number, height: number): Promise<string> {
  const jpeg = await sharp(input)
    .rotate() // respect EXIF orientation
    .resize(width, height, { fit: 'cover', position: sharp.strategy.attention })
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

/**
 * An expert's photo cropped to `width`×`height` around the most interesting
 * area (usually the face), as a JPEG data URI. Any format sharp reads works
 * (WebP and AVIF included, which Satori can't draw). Null when there is no
 * photo or it can't be loaded: cards then show the expert's initials.
 */
export async function loadPortrait(
  url: string | null | undefined,
  width: number,
  height: number,
): Promise<string | null> {
  if (!url || !isAllowedPhotoUrl(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return null;
    return await toJpegDataUri(Buffer.from(await response.arrayBuffer()), width, height);
  } catch (error) {
    console.warn('[og] Could not load expert photo', {
      url,
      error: error instanceof Error ? error.message : error,
    });
    return null;
  }
}

/** One of the site's own photos in public/img, cropped like `loadPortrait`. */
export async function loadSitePhoto(
  file: string,
  width: number,
  height: number,
): Promise<string | null> {
  try {
    const input = await readFile(join(process.cwd(), 'public/img', file));
    return await toJpegDataUri(input, width, height);
  } catch (error) {
    console.warn('[og] Could not load site photo', { file, error });
    return null;
  }
}

/** Renders a card to a JPEG response, cached at the edge. */
export async function renderCard(element: ReactElement, format: OgFormat): Promise<Response> {
  const { width, height } = OG_FORMATS[format];
  const png = new ImageResponse(element, { width, height, fonts: await loadFonts() });
  const jpeg = await sharp(Buffer.from(await png.arrayBuffer()))
    .jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toBuffer();

  return new Response(new Uint8Array(jpeg), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(jpeg.length),
      // Card URLs carry a content version (`v`), so a long shared cache is safe.
      'Cache-Control': 'public, max-age=3600, s-maxage=604800, stale-while-revalidate=86400',
    },
  });
}
