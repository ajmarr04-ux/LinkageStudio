import { parseSession, simplifyTargetPoints, type SessionDocument } from '@linkage-studio/core';

export const MAX_SHARE_URL_BYTES = 8192;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  let b64 = str.replaceAll('-', '+').replaceAll('_', '/');
  while (b64.length % 4 !== 0) {
    b64 += '=';
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Compress a SessionDocument via native CompressionStream('deflate-raw') and base64url-encode it.
 * Long target paths are simplified to <= 64 points before encoding per spec.
 */
export async function encodeSessionToPayload(doc: SessionDocument): Promise<string> {
  const compactDoc: SessionDocument =
    doc.target && doc.target.points.length > 64
      ? {
          ...doc,
          target: {
            ...doc.target,
            points: simplifyTargetPoints(doc.target.points, 64),
          },
        }
      : doc;
  const jsonBytes = new TextEncoder().encode(JSON.stringify(compactDoc));
  const stream = new Blob([jsonBytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return bytesToBase64Url(new Uint8Array(buf));
}

/**
 * Decode a base64url deflate-raw payload back into a validated SessionDocument.
 */
export async function decodeSessionFromPayload(payload: string): Promise<SessionDocument> {
  const compressed = base64UrlToBytes(payload);
  const stream = new Blob([new Uint8Array(compressed)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  const jsonStr = new TextDecoder().decode(buf);
  const parsed: unknown = JSON.parse(jsonStr);
  return parseSession(parsed);
}

/**
 * Build a full shareable URL (`#s=...`) and report whether it fits within the 8 kB limit.
 */
export async function buildShareUrl(
  doc: SessionDocument,
  baseUrl?: string,
): Promise<{ url: string; tooLong: boolean; byteLength: number }> {
  const payload = await encodeSessionToPayload(doc);
  const originAndPath =
    baseUrl ?? `${window.location.origin}${window.location.pathname}${window.location.search}`;
  const url = `${originAndPath}#s=${payload}`;
  const byteLength = new TextEncoder().encode(url).length;
  return {
    url,
    tooLong: byteLength > MAX_SHARE_URL_BYTES,
    byteLength,
  };
}

/**
 * Extract and decode a SessionDocument from a URL hash string (e.g. `#s=...`).
 * Returns null if no `#s=` parameter is present.
 */
export async function parseSessionFromHash(hash: string): Promise<SessionDocument | null> {
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!clean.startsWith('s=')) return null;
  const payload = clean.slice(2);
  if (!payload) return null;
  return decodeSessionFromPayload(payload);
}
