// XML 1.0 (fifth edition) with namespaces, for files nobody vouches for: no DOCTYPE, no entities of
// its own, no recursion, and time that grows evenly with length.
import type { Limits, ReadProblem, XmlElement } from './types.ts';

export const LIMITS: Limits = Object.freeze({
  size: 50_000_000,
  depth: 200,
  elements: 1_000_000,
  attributes: 1000,
});

export class ReadError extends Error {
  code: ReadProblem;
  line: number;
  column: number;
  constructor(code: ReadProblem, message: string, line: number, column: number) {
    super(message);
    this.name = 'ReadError';
    this.code = code;
    this.line = line;
    this.column = column;
  }
}

const XML_URI = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_URI = 'http://www.w3.org/2000/xmlns/';

const NAME_START =
  ':A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF' +
  '\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD' +
  '\\u{10000}-\\u{EFFFF}';
const NAME_REST = `${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F\\u2040`;
const NAME = new RegExp(`[${NAME_START}][${NAME_REST}]*`, 'uy');
const STARTS_NAME = new RegExp(`^[${NAME_START}]`, 'u');
const NOT_A_CHARACTER = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const SPACE = /[ \t\n]*/y;
const MARKUP = /[<&]/g;
const REFERENCE = /&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|([^\s&;<#"']+));/y;
const DECLARATION =
  /<\?xml[ \t\n]+version[ \t\n]*=[ \t\n]*(?:"(1\.[0-9]+)"|'(1\.[0-9]+)')(?:[ \t\n]+encoding[ \t\n]*=[ \t\n]*(?:"[A-Za-z][\w.-]*"|'[A-Za-z][\w.-]*'))?(?:[ \t\n]+standalone[ \t\n]*=[ \t\n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \t\n]*\?>/y;
const DECLARED_ENCODING =
  /^<\?xml[ \t\r\n][^>]*?[ \t\r\n]encoding[ \t\r\n]*=[ \t\r\n]*["']([^"'>]*)["']/;
const LINE_END = /\r\n?/g;
const ATTRIBUTE_BLANK = /[\t\n]/g;
const HIGH_BYTES = /[\u0080-\u009F]/g;
const ENTITIES = new Map([
  ['lt', '<'],
  ['gt', '>'],
  ['amp', '&'],
  ['quot', '"'],
  ['apos', "'"],
]);
/** What windows-1252 has at 0x80 to 0x9F, where ISO-8859-1 has control characters. */
const WINDOWS_1252 =
  '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F' +
  '\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178';
const CHUNK = 8192;
/** Shared, because most elements have none and a map for each takes most of the memory. */
const NO_ATTRIBUTES: ReadonlyMap<string, string> = new Map();

// --- bytes to text -----------------------------------------------------------------------------

function wrongEncoding(message: string): ReadError {
  return new ReadError('encoding', message, 1, 1);
}

function strict(label: string, bytes: Uint8Array): string {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    throw wrongEncoding('The bytes of the file do not fit its encoding.');
  }
}

/** One character for each byte: ISO-8859-1. */
function latin1(bytes: Uint8Array): string {
  const parts: string[] = [];
  // Stryker disable next-line EqualityOperator: one more piece would be empty.
  for (let at = 0; at < bytes.length; at += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(at, at + CHUNK)));
  }
  return parts.join('');
}

function declared(start: string): string | null {
  // Stryker disable next-line OptionalChaining: a match always holds the name.
  return DECLARED_ENCODING.exec(start)?.[1]?.toLowerCase() ?? null;
}

function utf16(bytes: Uint8Array, label: string): string {
  const text = strict(label, bytes);
  const name = declared(text);
  if (name !== null && name !== 'utf-16' && name !== label) {
    throw wrongEncoding('The file is UTF-16 and says it is something else.');
  }
  return text;
}

function singleBytes(bytes: Uint8Array, name: string | null): string {
  if (name === 'iso-8859-1') return latin1(bytes);
  if (name === 'windows-1252') {
    return latin1(bytes).replace(HIGH_BYTES, (c) => WINDOWS_1252.charAt(c.charCodeAt(0) - 0x80));
  }
  if (name === 'us-ascii' && bytes.every((byte) => byte < 0x80)) return latin1(bytes);
  if (name === 'us-ascii') throw wrongEncoding('The file says US-ASCII and holds other bytes.');
  throw wrongEncoding('The encoding of the file is not one that is read.');
}

function decode(bytes: Uint8Array): string {
  const [first, second, third] = bytes;
  if (first === 0xff && second === 0xfe) return utf16(bytes, 'utf-16le');
  if (first === 0xfe && second === 0xff) return utf16(bytes, 'utf-16be');
  if (first === 0 || second === 0) throw wrongEncoding('UTF-16 is only read with its mark.');
  const marked = first === 0xef && second === 0xbb && third === 0xbf;
  const name = declared(latin1(bytes.subarray(marked ? 3 : 0, 200)));
  if (name === null || name === 'utf-8') return strict('utf-8', bytes);
  if (marked || name.startsWith('utf-16')) {
    throw wrongEncoding('The file is not in the encoding it names.');
  }
  return singleBytes(bytes, name);
}

function textOfInput(input: string | Uint8Array, limits: Limits): string {
  if (input.length > limits.size) throw new ReadError('limit', 'The file is too large.', 1, 1);
  const text = typeof input === 'string' ? input : decode(input);
  return (text.startsWith('\uFEFF') ? text.slice(1) : text).replace(LINE_END, '\n');
}

// --- the tree ------------------------------------------------------------------------------------

interface Element extends XmlElement {
  children: (XmlElement | string)[];
}

interface Open {
  element: Element;
  /** The name as written, which the end tag must repeat. */
  raw: string;
  /** Prefixes this element declared. */
  declared: string[];
  /** Text not yet added: what stands on both sides of a comment or CDATA is one string. */
  text: string[];
}

interface Written {
  name: string;
  value: string;
  at: number;
}

interface Tag {
  raw: string;
  at: number;
  attributes: Written[];
  empty: boolean;
}

function add(open: Open, text: string): void {
  if (text !== '') open.text.push(text);
}

function flush(open: Open): void {
  if (open.text.length === 0) return;
  open.element.children.push(open.text.join(''));
  open.text = [];
}

class Reader {
  readonly source: string;
  readonly limits: Limits;
  at = 0;
  elements = 0;
  line = 1;
  lineStart = 0;
  nextLine: number;
  readonly open: Open[] = [];
  readonly prefixes = new Map<string, string[]>([['xml', [XML_URI]]]);

  constructor(source: string, limits: Limits) {
    this.source = source;
    this.limits = limits;
    this.nextLine = source.indexOf('\n');
  }

  /** The place of a position further on than the last one asked for. */
  place(index: number): { line: number; column: number } {
    // Stryker disable next-line EqualityOperator: a tag never starts at a line end.
    while (this.nextLine !== -1 && this.nextLine < index) {
      this.line += 1;
      this.lineStart = this.nextLine + 1;
      this.nextLine = this.source.indexOf('\n', this.lineStart);
    }
    return { line: this.line, column: index - this.lineStart + 1 };
  }

  /** Counts from the start: only one error is ever thrown. */
  error(code: ReadProblem, message: string, index: number): ReadError {
    let line = 1;
    let start = 0;
    for (let next = this.source.indexOf('\n'); next !== -1 && next < index; ) {
      line += 1;
      start = next + 1;
      next = this.source.indexOf('\n', start);
    }
    return new ReadError(code, message, line, index - start + 1);
  }

  bad(message: string, index = this.at): ReadError {
    return this.error('syntax', message, index);
  }

  characters(from: number, to: number): string {
    const part = this.source.slice(from, to);
    const found = part.search(NOT_A_CHARACTER);
    if (found !== -1)
      throw this.bad('The file holds a character XML does not allow.', from + found);
    return part;
  }

  space(): boolean {
    SPACE.lastIndex = this.at;
    SPACE.exec(this.source);
    const found = SPACE.lastIndex > this.at;
    this.at = SPACE.lastIndex;
    return found;
  }

  name(): string {
    NAME.lastIndex = this.at;
    const found = NAME.exec(this.source)?.[0];
    if (found === undefined) throw this.bad('A name is expected here.');
    this.at += found.length;
    return found;
  }

  expect(text: string): void {
    if (!this.source.startsWith(text, this.at)) throw this.bad('The markup is not complete.');
    this.at += text.length;
  }

  /** The position of the next `end`, which must be there. */
  find(end: string, from: number): number {
    const found = this.source.indexOf(end, from);
    if (found === -1) throw this.bad('The file ends inside markup.');
    return found;
  }

  comment(): void {
    const end = this.find('--', this.at + 4);
    this.characters(this.at + 4, end);
    if (this.source.charAt(end + 2) !== '>') throw this.bad('A comment may not hold "--".', end);
    this.at = end + 3;
  }

  instruction(): void {
    const start = this.at;
    this.at += 2;
    const target = this.name();
    if (target.toLowerCase() === 'xml') {
      throw this.bad('The XML declaration may only stand at the start.', start);
    }
    if (target.includes(':')) {
      throw this.error('namespace', 'This name may not have a colon.', start);
    }
    if (!(this.space() || this.source.startsWith('?>', this.at))) {
      throw this.bad('A processing instruction is not complete.');
    }
    const end = this.find('?>', this.at);
    this.characters(this.at, end);
    this.at = end + 2;
  }

  declaration(): void {
    if (!(this.source.startsWith('<?xml') && ' \t\n?'.includes(this.source.charAt(5)))) return;
    DECLARATION.lastIndex = 0;
    const found = DECLARATION.exec(this.source);
    if (found === null) throw this.bad('The XML declaration cannot be read.', 0);
    if ((found[1] ?? found[2]) === '1.1') {
      throw this.error('version', 'XML 1.1 is not read, only XML 1.0.', 0);
    }
    this.at = found[0].length;
  }

  /** Blanks, comments and processing instructions around the root. */
  between(): void {
    for (;;) {
      this.space();
      if (this.source.startsWith('<!--', this.at)) this.comment();
      else if (this.source.startsWith('<?', this.at)) this.instruction();
      else return;
    }
  }

  reference(): string {
    REFERENCE.lastIndex = this.at;
    const found = REFERENCE.exec(this.source);
    if (found === null) throw this.bad('An "&" does not start a reference.');
    const [all, hex, decimal, name] = found;
    let value: string | undefined;
    if (name === undefined) {
      const point = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
      value = point <= 0x10ffff ? String.fromCodePoint(point) : '\0';
      if (NOT_A_CHARACTER.test(value)) {
        throw this.bad('A numbered character is not allowed in XML.');
      }
    } else {
      value = ENTITIES.get(name);
      if (value === undefined) {
        throw this.error('entity', 'Only the five named entities of XML are read.', this.at);
      }
    }
    this.at += all.length;
    return value;
  }

  value(): string {
    const quote = this.source.charAt(this.at);
    if (quote !== '"' && quote !== "'") throw this.bad('An attribute value needs quotes.');
    const end = this.find(quote, this.at + 1);
    this.at += 1;
    const parts: string[] = [];
    const literal = (to: number) => {
      const part = this.characters(this.at, to);
      const less = part.indexOf('<');
      if (less !== -1) throw this.bad('A "<" may not stand in an attribute.', this.at + less);
      parts.push(part.replace(ATTRIBUTE_BLANK, ' '));
      this.at = to;
    };
    const written = this.source.slice(this.at, end);
    for (let amp = written.indexOf('&'), from = this.at; amp !== -1; ) {
      literal(from + amp);
      parts.push(this.reference());
      amp = written.indexOf('&', this.at - from);
    }
    literal(end);
    this.at = end + 1;
    return parts.join('');
  }

  tag(): Tag {
    const at = this.at;
    this.at += 1;
    const raw = this.name();
    const attributes: Written[] = [];
    const seen = new Set<string>();
    for (;;) {
      const spaced = this.space();
      const next = this.source.charAt(this.at);
      if (next === '>' || next === '/') break;
      if (!spaced) throw this.bad('A tag is not complete.');
      const start = this.at;
      const name = this.name();
      if (seen.has(name)) throw this.bad('An attribute stands twice.', start);
      seen.add(name);
      if (seen.size > this.limits.attributes) {
        throw this.error('limit', 'An element has too many attributes.', start);
      }
      this.space();
      this.expect('=');
      this.space();
      attributes.push({ name, value: this.value(), at: start });
    }
    const empty = this.source.charAt(this.at) === '/';
    this.expect(empty ? '/>' : '>');
    return { raw, at, attributes, empty };
  }

  /** The prefix and the local part of a name. */
  qualified(name: string, at: number): [string, string] {
    const colon = name.indexOf(':');
    if (colon === -1) return ['', name];
    const local = name.slice(colon + 1);
    if (colon === 0 || local.includes(':') || !STARTS_NAME.test(local)) {
      throw this.error('namespace', 'A name has a colon where it may not.', at);
    }
    return [name.slice(0, colon), local];
  }

  declare(prefix: string, uri: string, at: number): void {
    const reserved =
      prefix === 'xmlns' ||
      uri === XMLNS_URI ||
      (prefix === 'xml') !== (uri === XML_URI) ||
      (prefix !== '' && uri === '');
    if (reserved) throw this.error('namespace', 'A namespace is declared as it may not be.', at);
    const stack = this.prefixes.get(prefix);
    if (stack === undefined) this.prefixes.set(prefix, [uri]);
    else stack.push(uri);
  }

  namespaceOf(prefix: string, at: number): string {
    const uri = this.prefixes.get(prefix)?.at(-1);
    if (uri !== undefined) return uri;
    if (prefix === '') return '';
    throw this.error('namespace', 'A prefix is used that nobody declared.', at);
  }

  /** Takes up the declarations of a tag and gives back the other attributes. */
  declarations(tag: Tag): { rest: Written[]; declared: string[] } {
    const rest: Written[] = [];
    // Stryker disable next-line ArrayDeclaration: a prefix nobody declared has nothing to forget.
    const declared: string[] = [];
    for (const attribute of tag.attributes) {
      const [prefix, local] = this.qualified(attribute.name, attribute.at);
      if (attribute.name !== 'xmlns' && prefix !== 'xmlns') {
        rest.push(attribute);
        continue;
      }
      const name = prefix === 'xmlns' ? local : '';
      this.declare(name, attribute.value, attribute.at);
      declared.push(name);
    }
    return { rest, declared };
  }

  attributes(written: Written[]): ReadonlyMap<string, string> {
    // Stryker disable next-line ConditionalExpression: this only saves memory.
    if (written.length === 0) return NO_ATTRIBUTES;
    const all = new Map<string, string>();
    for (const { name, value, at } of written) {
      const [prefix, local] = this.qualified(name, at);
      const key = prefix === '' ? local : `{${this.namespaceOf(prefix, at)}}${local}`;
      if (all.has(key)) throw this.error('namespace', 'An attribute stands twice.', at);
      all.set(key, value);
    }
    return all;
  }

  start(): Element {
    this.elements += 1;
    if (this.elements > this.limits.elements) {
      throw this.error('limit', 'The file has too many elements.', this.at);
    }
    if (this.open.length >= this.limits.depth) {
      throw this.error('limit', 'The elements stand too deep inside one another.', this.at);
    }
    const tag = this.tag();
    const { rest, declared } = this.declarations(tag);
    const [prefix, name] = this.qualified(tag.raw, tag.at);
    if (prefix === 'xmlns') throw this.error('namespace', 'No element may be "xmlns".', tag.at);
    const element: Element = {
      name,
      namespace: this.namespaceOf(prefix, tag.at),
      attributes: this.attributes(rest),
      children: [],
      ...this.place(tag.at),
    };
    const parent = this.open.at(-1);
    if (parent !== undefined) {
      flush(parent);
      parent.element.children.push(element);
    }
    const open: Open = { element, raw: tag.raw, declared, text: [] };
    if (tag.empty) this.forget(open);
    else this.open.push(open);
    return element;
  }

  forget({ declared }: Open): void {
    // Stryker disable next-line OptionalChaining: what was declared is there.
    for (const prefix of declared) this.prefixes.get(prefix)?.pop();
  }

  end(current: Open): void {
    const start = this.at;
    this.at += 2;
    if (this.name() !== current.raw) throw this.bad('An end tag does not fit.', start);
    this.space();
    this.expect('>');
    flush(current);
    this.forget(current);
    this.open.pop();
  }

  text(current: Open): void {
    MARKUP.lastIndex = this.at;
    const to = MARKUP.exec(this.source)?.index ?? this.source.length;
    const part = this.characters(this.at, to);
    const closing = part.indexOf(']]>');
    if (closing !== -1) throw this.bad('"]]>" may not stand in text.', this.at + closing);
    add(current, part);
    this.at = to;
  }

  cdata(current: Open): void {
    const end = this.find(']]>', this.at + 9);
    add(current, this.characters(this.at + 9, end));
    this.at = end + 3;
  }

  /** One piece of what stands inside an element. */
  step(current: Open): void {
    const first = this.source.charAt(this.at);
    if (first === '&') add(current, this.reference());
    else if (first !== '<') this.text(current);
    else if (this.source.startsWith('</', this.at)) this.end(current);
    else if (this.source.startsWith('<!--', this.at)) this.comment();
    else if (this.source.startsWith('<![CDATA[', this.at)) this.cdata(current);
    else if (this.source.startsWith('<?', this.at)) this.instruction();
    else this.start();
  }

  document(): XmlElement {
    this.declaration();
    this.between();
    if (this.source.startsWith('<!DOCTYPE', this.at)) {
      throw this.error('doctype', 'A file with a document type declaration is not read.', this.at);
    }
    if (this.source.charAt(this.at) !== '<') throw this.bad('This is not an XML document.');
    const root = this.start();
    for (let current = this.open.at(-1); current !== undefined; current = this.open.at(-1)) {
      if (this.at >= this.source.length) throw this.bad('The file ends before its last end tag.');
      this.step(current);
    }
    this.between();
    if (this.at < this.source.length) throw this.bad('Something stands after the end.');
    return root;
  }
}

/** A limit that is not named keeps its default. */
export function readXml(input: string | Uint8Array, limits: Partial<Limits> = {}): XmlElement {
  const all: Limits = {
    size: limits.size ?? LIMITS.size,
    depth: limits.depth ?? LIMITS.depth,
    elements: limits.elements ?? LIMITS.elements,
    attributes: limits.attributes ?? LIMITS.attributes,
  };
  return new Reader(textOfInput(input, all), all).document();
}
