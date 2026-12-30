import type { TranslationNote } from '../types';

const GZIP_THRESHOLD_CHARS = 240;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function gzipStringToBase64(input: string): Promise<string | null> {
  if (typeof CompressionStream === 'undefined' || typeof Blob === 'undefined') {
    return null;
  }
  try {
    const stream = new Blob([input]).stream().pipeThrough(new CompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    return bytesToBase64(new Uint8Array(buffer));
  } catch {
    return null;
  }
}

async function gunzipBase64ToString(base64: string): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined') {
    return null;
  }
  try {
    const bytes = base64ToBytes(base64);
    const stream = new Blob([
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    ])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  } catch {
    return null;
  }
}

/**
 * Compact Firestore note encoder:
 * - Drops redundant `id` (uses Firestore doc ID)
 * - Drops duplicate `translatedText` / `targetLang` when identical
 * - Selectively gzips long text (>240 chars) only when strictly smaller
 */
export async function encodeCompactNote(note: {
  userId: string;
  originalText: string;
  translatedText?: string;
  sourceLang: string;
  targetLang?: string;
  category: string;
  timestamp: number;
}): Promise<Record<string, unknown>> {
  const orig = note.originalText.trim().slice(0, 4999);
  const trans = (note.translatedText ?? orig).trim().slice(0, 4999);
  const sLang = (note.sourceLang || 'Detected').trim().slice(0, 60);
  const tLang = (note.targetLang || sLang).trim().slice(0, 60);
  const category = (note.category || 'General').trim().slice(0, 80);

  const payload: Record<string, unknown> = {
    userId: note.userId,
    lang: sLang,
    category,
    timestamp: note.timestamp,
  };

  if (orig.length > GZIP_THRESHOLD_CHARS) {
    const compressed = await gzipStringToBase64(orig);
    if (compressed && compressed.length < orig.length && compressed.length <= 6000) {
      payload.textGzip = compressed;
      payload.enc = 'gzip';
    } else {
      payload.text = orig;
    }
  } else {
    payload.text = orig;
  }

  if (trans.length > 0 && trans !== orig) {
    payload.translatedText = trans;
    if (tLang !== sLang) {
      payload.targetLang = tLang;
    }
  }

  return payload;
}

/**
 * Transparently decodes both compact (`text` / `textGzip` + `lang`)
 * and legacy (`id` + `originalText` + `translatedText` + `sourceLang` + `targetLang`) notes.
 */
export async function decodeStoredNote(
  docId: string,
  data: Record<string, unknown>
): Promise<TranslationNote> {
  let primaryText = '';

  if (data.enc === 'gzip' && typeof data.textGzip === 'string') {
    const decompressed = await gunzipBase64ToString(data.textGzip);
    primaryText = decompressed ?? '[Compressed note — open in a modern browser to view]';
  } else if (typeof data.text === 'string') {
    primaryText = data.text;
  } else if (typeof data.originalText === 'string') {
    primaryText = data.originalText;
  }

  const lang =
    typeof data.lang === 'string' && data.lang.trim()
      ? data.lang
      : typeof data.sourceLang === 'string' && data.sourceLang.trim()
      ? data.sourceLang
      : 'Detected';

  const translatedText =
    typeof data.translatedText === 'string' && data.translatedText.trim()
      ? data.translatedText
      : primaryText;

  const targetLang =
    typeof data.targetLang === 'string' && data.targetLang.trim()
      ? data.targetLang
      : lang;

  return {
    id: docId,
    userId: typeof data.userId === 'string' ? data.userId : '',
    originalText: primaryText,
    translatedText,
    sourceLang: lang,
    targetLang,
    category:
      typeof data.category === 'string' && data.category.trim() ? data.category : 'General',
    timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
  };
}
