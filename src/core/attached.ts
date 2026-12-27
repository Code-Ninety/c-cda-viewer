// A record that is another file in a CDA envelope. The file is measured, never opened or fetched.
import type { AttachedFile, Notice, XmlElement } from './types.ts';
import { child, fold, notice, quoted, textContent } from './values.ts';

const BASE64_BLANKS = /[ \t\r\n]+/g;

function decoded(written: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(written.replace(BASE64_BLANKS, '')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** What the envelope holds itself: its size, and its words when it is plain text. */
function held(text: XmlElement, notices: Notice[]): Pick<AttachedFile, 'bytes' | 'text'> {
  const written = textContent(text);
  const encoded = text.attributes.get('representation') === 'B64';
  if (fold(written) === '') return { bytes: null, text: null };
  const bytes = encoded ? decoded(written) : new TextEncoder().encode(written);
  if (bytes === null) {
    notices.push(notice('unreadable', 'The attached file cannot be decoded.', text));
    return { bytes: null, text: null };
  }
  const plain = (text.attributes.get('mediaType') ?? 'text/plain') === 'text/plain';
  if (!plain) return { bytes: bytes.length, text: null };
  const words = encoded ? utf8(bytes) : written;
  if (words === null) {
    notices.push(notice('unreadable', 'The attached text is not UTF-8 and cannot be read.', text));
  }
  return { bytes: bytes.length, text: words };
}

function notShown(file: AttachedFile): string {
  if (file.reference !== null) {
    return `The record is a file elsewhere that is not opened: ${quoted(file.reference)}`;
  }
  const size = file.bytes === null ? 'no content' : `${file.bytes.toLocaleString('en-US')} bytes`;
  const kind = file.mediaType ?? 'no media type';
  return `The record is an attached file that is not shown here (${kind}, ${size}).`;
}

export function readAttached(body: XmlElement, notices: Notice[]): AttachedFile {
  const text = child(body, 'text') ?? { ...body, attributes: new Map(), children: [] };
  const reference = child(text, 'reference')?.attributes.get('value') ?? null;
  const before = notices.length;
  const content = reference === null ? held(text, notices) : { bytes: null, text: null };
  const file = { mediaType: text.attributes.get('mediaType') ?? null, ...content, reference };
  if (file.text === null && notices.length === before) {
    notices.push(notice('notShown', notShown(file), text));
  }
  return file;
}
