// The text of a section: CDA's narrative markup as blocks and inline pieces. Words are never lost in
// silence: what cannot stand where it is, is shown as words or told in a notice.
import type { Block, Cell, Inline, Notice, Row, Style, Text, XmlElement } from './types.ts';
import { fold, HL7, notice, quoted, textContent } from './values.ts';

interface Context {
  styles: readonly Style[];
  revised: Text['revised'];
}

interface Reading {
  footnotes: ReadonlyMap<string, number>;
  notices: Notice[];
}

/** Blocks as they are built: inline pieces wait until a block or the end closes their paragraph. */
interface Flow {
  blocks: Block[];
  waiting: Inline[];
}

type Handler = (reading: Reading, flow: Flow, element: XmlElement, context: Context) => void;

const PLAIN: Context = { styles: [], revised: null };
const STYLE_CODES = new Map<string, Style>([
  ['Bold', 'bold'],
  ['Italics', 'italics'],
  ['Underline', 'underline'],
  ['Emphasis', 'emphasis'],
]);
const BLANKS = /[ \t\r\n\u00a0]+/g;
const SPANS = /^[0-9]{1,4}$/;

/** The key under which a footnote is numbered. */
export function footnoteKey(element: XmlElement): string {
  return element.attributes.get('ID') ?? `@${element.line}:${element.column}`;
}

function styled(context: Context, styles: Style[]): Context {
  const added = [...new Set(styles)].filter((style) => !context.styles.includes(style));
  return added.length === 0 ? context : { ...context, styles: [...context.styles, ...added] };
}

function contextOf(element: XmlElement, outer: Context): Context {
  const codes = element.attributes.get('styleCode')?.split(' ') ?? [];
  const context = styled(
    outer,
    codes.flatMap((code) => STYLE_CODES.get(code) ?? []),
  );
  const revised = element.attributes.get('revised');
  return revised === 'insert' || revised === 'delete' ? { ...context, revised } : context;
}

// --- paragraphs ----------------------------------------------------------------------------------

function sameLook(one: Text, other: Text): boolean {
  return one.revised === other.revised && one.styles.join() === other.styles.join();
}

/** Text of the same look, side by side, is one piece. */
function joined(pieces: Inline[]): Inline[] {
  const result: Inline[] = [];
  let run: string[] = [];
  let look: Text | undefined;
  const close = () => {
    if (look !== undefined) result.push({ ...look, text: run.join('') });
    look = undefined;
    run = [];
  };
  for (const piece of pieces) {
    if (piece.kind !== 'text') {
      close();
      result.push(piece);
      continue;
    }
    if (look !== undefined && !sameLook(look, piece)) close();
    look ??= piece;
    run.push(piece.text);
  }
  close();
  return result;
}

/** Folds blanks across pieces and takes them away at both ends and around line breaks. */
function folded(pieces: Inline[]): Inline[] {
  const result: Inline[] = [];
  let atStart = true;
  const trimEnd = () => {
    const last = result.at(-1);
    if (last?.kind !== 'text' || !last.text.endsWith(' ')) return;
    const text = last.text.slice(0, -1);
    if (text === '') result.pop();
    else result[result.length - 1] = { ...last, text };
  };
  for (const piece of pieces) {
    if (piece.kind !== 'text') {
      if (piece.kind === 'break') trimEnd();
      result.push(piece);
      atStart = piece.kind === 'break';
      continue;
    }
    let text = piece.text.replace(BLANKS, ' ');
    if (atStart && text.startsWith(' ')) text = text.slice(1);
    if (text === '') continue;
    result.push({ ...piece, text });
    atStart = text.endsWith(' ');
  }
  trimEnd();
  return joined(result);
}

function flush(flow: Flow): void {
  const content = folded(flow.waiting);
  flow.waiting = [];
  if (content.some((piece) => piece.kind !== 'break')) {
    flow.blocks.push({ kind: 'paragraph', caption: [], content });
  }
}

function put(flow: Flow, block: Block): void {
  flush(flow);
  flow.blocks.push(block);
}

function newFlow(): Flow {
  return { blocks: [], waiting: [] };
}

function done(flow: Flow): Block[] {
  flush(flow);
  return flow.blocks;
}

// --- walking -------------------------------------------------------------------------------------

function words(flow: Flow, text: string, { styles, revised }: Context): void {
  flow.waiting.push({ kind: 'text', text, styles, revised });
}

function walk(reading: Reading, flow: Flow, element: XmlElement, context: Context): void {
  for (const one of element.children) {
    if (typeof one === 'string') words(flow, one, context);
    else visit(reading, flow, one, context);
  }
}

function visit(reading: Reading, flow: Flow, element: XmlElement, context: Context): void {
  const handler = element.namespace === HL7 ? HANDLERS.get(element.name) : undefined;
  (handler ?? stray)(reading, flow, element, contextOf(element, context));
}

function say(reading: Reading, message: string, element: XmlElement): void {
  reading.notices.push(notice('notShown', message, element));
}

function misplaced(reading: Reading, element: XmlElement): void {
  say(
    reading,
    `${quoted(element.name)} does not belong in the text of a section. Only its words are shown.`,
    element,
  );
}

const stray: Handler = (reading, flow, element, context) => {
  misplaced(reading, element);
  walk(reading, flow, element, context);
};

/** A caption is a line: what it holds beyond its first paragraph follows the thing it names. */
function captionOf(
  reading: Reading,
  elements: XmlElement[],
  context: Context,
): { caption: Inline[]; after: Block[] } {
  const flow = newFlow();
  for (const element of elements) walk(reading, flow, element, contextOf(element, context));
  const blocks = done(flow);
  const [first] = blocks;
  if (first?.kind !== 'paragraph') return { caption: [], after: blocks };
  return { caption: first.content, after: blocks.slice(1) };
}

function isCaption(one: XmlElement | string): one is XmlElement {
  return typeof one !== 'string' && one.name === 'caption' && one.namespace === HL7;
}

/** The children without the captions, and the captions. */
function split(element: XmlElement): { captions: XmlElement[]; rest: (XmlElement | string)[] } {
  return {
    captions: element.children.filter(isCaption),
    rest: element.children.filter((one) => !isCaption(one)),
  };
}

const paragraph: Handler = (reading, flow, element, context) => {
  flush(flow);
  const { captions, rest } = split(element);
  const { caption, after } = captionOf(reading, captions, context);
  const inner = newFlow();
  walk(reading, inner, { ...element, children: rest }, context);
  const blocks = [...done(inner), ...after];
  const [first] = blocks;
  if (caption.length > 0) {
    if (first?.kind === 'paragraph' && first.caption.length === 0) first.caption = caption;
    else blocks.unshift({ kind: 'paragraph', caption, content: [] });
  }
  for (const block of blocks) flow.blocks.push(block);
};

const list: Handler = (reading, flow, element, context) => {
  const { captions, rest } = split(element);
  const { caption, after } = captionOf(reading, captions, context);
  const items: Block[][] = [];
  for (const one of rest) {
    if (typeof one === 'string') {
      if (fold(one) !== '') {
        say(
          reading,
          `Text outside the items of a list is not shown: ${quoted(fold(one))}`,
          element,
        );
      }
      continue;
    }
    const inner = newFlow();
    if (one.name === 'br' && one.children.length === 0) continue;
    if (one.name === 'item' && one.namespace === HL7) item(reading, inner, one, context);
    else visit(reading, inner, strayed(reading, one), context);
    items.push(done(inner));
  }
  const ordered = element.attributes.get('listType') === 'ordered';
  put(flow, { kind: 'list', ordered, caption, items });
  for (const block of after) flow.blocks.push(block);
};

/** Says that an element stands in a wrong place and gives it back as one that only holds words. */
function strayed(reading: Reading, element: XmlElement): XmlElement {
  misplaced(reading, element);
  return { ...element, name: 'content', namespace: HL7 };
}

function item(reading: Reading, flow: Flow, element: XmlElement, outer: Context): void {
  const context = contextOf(element, outer);
  const { captions, rest } = split(element);
  if (captions.length > 0) {
    const { caption, after } = captionOf(reading, captions, context);
    put(flow, { kind: 'paragraph', caption, content: [] });
    for (const block of after) flow.blocks.push(block);
  }
  walk(reading, flow, { ...element, children: rest }, context);
}

// --- tables --------------------------------------------------------------------------------------

/** A part of a table as it is built. */
interface Table {
  caption: XmlElement[];
  head: Row[];
  body: Row[];
  foot: Row[];
}

/** What stands outside every cell is told in full, so that no word is lost. */
function outside(reading: Reading, text: string, element: XmlElement): void {
  say(reading, `Text outside the cells of a table is not shown: "${text}"`, element);
}

/** The elements among the children; other text is told. */
function insideTable(reading: Reading, element: XmlElement): XmlElement[] {
  return element.children.flatMap((one) => {
    if (typeof one !== 'string') return [one];
    if (fold(one) !== '') outside(reading, fold(one), element);
    return [];
  });
}

const TABLE_NAMES = new Set(['thead', 'tbody', 'tfoot', 'tr', 'th', 'td']);

/**
 * An element that does not belong among rows or cells. True when it holds some of them, which are
 * then read; otherwise its words are told. A line break there says nothing.
 */
function wraps(reading: Reading, element: XmlElement): boolean {
  if (element.children.some((one) => typeof one !== 'string' && TABLE_NAMES.has(one.name))) {
    misplaced(reading, element);
    return true;
  }
  const text = fold(textContent(element));
  if (text !== '') outside(reading, text, element);
  else if (element.name !== 'br') misplaced(reading, element);
  return false;
}

function span(value: string | undefined): number {
  const number = value !== undefined && SPANS.test(value) ? Number(value) : 1;
  return number >= 1 && number <= 1000 ? number : 1;
}

function cell(reading: Reading, element: XmlElement, outer: Context): Cell {
  const flow = newFlow();
  walk(reading, flow, element, contextOf(element, outer));
  return {
    header: element.name === 'th',
    columnSpan: span(element.attributes.get('colspan')),
    rowSpan: span(element.attributes.get('rowspan')),
    content: done(flow),
  };
}

function isCell(element: XmlElement): boolean {
  return element.namespace === HL7 && (element.name === 'td' || element.name === 'th');
}

function row(reading: Reading, element: XmlElement, outer: Context): Row {
  const context = contextOf(element, outer);
  return insideTable(reading, element).flatMap((one) => {
    if (isCell(one)) return [cell(reading, one, context)];
    return wraps(reading, one) ? row(reading, one, context) : [];
  });
}

const PARTS = new Map<string, 'head' | 'body' | 'foot'>([
  ['thead', 'head'],
  ['tbody', 'body'],
  ['tfoot', 'foot'],
]);

/** The children of one child of a table, each taken as a part of the table again. */
function tableParts(
  reading: Reading,
  table: Table,
  rows: Row[],
  element: XmlElement,
  context: Context,
): void {
  for (const one of insideTable(reading, element)) {
    tablePart(reading, table, rows, one, context);
  }
}

/** One child of a table or of one of its three parts. */
function tablePart(
  reading: Reading,
  table: Table,
  rows: Row[],
  element: XmlElement,
  context: Context,
): void {
  const name = element.namespace === HL7 ? element.name : '';
  const part = PARTS.get(name);
  if (name === 'tr') rows.push(row(reading, element, context));
  else if (part !== undefined) {
    tableParts(reading, table, table[part], element, contextOf(element, context));
  } else if (name === 'caption') table.caption.push(element);
  else if (name === 'colgroup' || name === 'col') {
    tableParts(reading, table, rows, element, context);
  } else if (wraps(reading, element)) tableParts(reading, table, rows, element, context);
}

const tableElement: Handler = (reading, flow, element, context) => {
  const table: Table = { caption: [], head: [], body: [], foot: [] };
  tableParts(reading, table, table.body, element, context);
  const { caption, after } = captionOf(reading, table.caption, context);
  const { head, body, foot } = table;
  put(flow, { kind: 'table', caption, head, body, foot });
  for (const block of after) flow.blocks.push(block);
};

// --- the other elements ----------------------------------------------------------------------------

const lineBreak: Handler = (reading, flow, element, context) => {
  flow.waiting.push({ kind: 'break' });
  walk(reading, flow, element, context);
};

function marked(style: Style): Handler {
  return (reading, flow, element, context) => {
    walk(reading, flow, element, styled(context, [style]));
  };
}

const link: Handler = (reading, flow, element, context) => {
  const address = element.attributes.get('href');
  if (address !== undefined && !address.startsWith('#')) {
    say(reading, `A link is shown as text only. It leads to: ${address}`, element);
  }
  walk(reading, flow, element, context);
};

const picture: Handler = (reading, flow, element, context) => {
  say(reading, 'A picture is not shown.', element);
  const { captions, rest } = split(element);
  for (const one of captions) walk(reading, flow, one, context);
  walk(reading, flow, { ...element, children: rest }, context);
};

const footnote: Handler = (reading, flow, element, context) => {
  const inner = newFlow();
  walk(reading, inner, element, context);
  const number = reading.footnotes.get(footnoteKey(element)) ?? 0;
  put(flow, { kind: 'footnote', number, content: done(inner) });
};

const footnoteRef: Handler = (reading, flow, element, context) => {
  const id = element.attributes.get('IDREF') ?? '';
  const number = reading.footnotes.get(id) ?? null;
  if (number === null) {
    const message = `A footnote mark points to a footnote that is not in the file: ${quoted(id)}`;
    reading.notices.push(notice('brokenReference', message, element));
  }
  flow.waiting.push({ kind: 'footnoteRef', number });
  if (textContent(element) !== '') walk(reading, flow, element, context);
};

const HANDLERS = new Map<string, Handler>([
  ['content', walk],
  ['paragraph', paragraph],
  ['list', list],
  ['table', tableElement],
  ['br', lineBreak],
  ['sub', marked('sub')],
  ['sup', marked('sup')],
  ['linkHtml', link],
  ['renderMultiMedia', picture],
  ['footnote', footnote],
  ['footnoteRef', footnoteRef],
]);

export function readNarrative(
  text: XmlElement,
  footnotes: ReadonlyMap<string, number>,
): { content: Block[]; notices: Notice[] } {
  const reading: Reading = { footnotes, notices: [] };
  const flow = newFlow();
  walk(reading, flow, text, contextOf(text, PLAIN));
  return { content: done(flow), notices: reading.notices };
}
