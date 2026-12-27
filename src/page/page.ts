// The page. Everything from a file reaches the document as text, through elements named here.
import example from '../../test/official/samples/documents-referral-note-referral-note-e56d.xml';
import { checkDocument, ONLY_SECTIONS, wholeChecked } from '../core/check.ts';
import { readDocument } from '../core/document.ts';
import { headerFields } from '../core/text.ts';
import type {
  Block,
  ClinicalDocument,
  Inline,
  Notice,
  Row,
  Section,
  Style,
} from '../core/types.ts';
import { clean } from '../core/values.ts';
import { LIMITS, ReadError } from '../core/xml.ts';

const MOST_FINDINGS = 500;
const MOST_CELLS = 5000;
/** Beyond this, cells no longer span: a small file could ask for tables that crash the browser. */
const MOST_SPAN_AREA = 1_000_000;

const KINDS: Record<Notice['kind'], string> = {
  missing: 'Missing',
  noInformation: 'No information',
  onlyCoded: 'Only in coded data',
  brokenReference: 'Broken reference',
  notShown: 'Not shown',
  unreadable: 'Unreadable',
};

const STYLES: Record<Style, 'b' | 'i' | 'em' | 'span' | 'sup' | 'sub'> = {
  bold: 'b',
  italics: 'i',
  emphasis: 'em',
  underline: 'span',
  sup: 'sup',
  sub: 'sub',
};

type Child = Node | string;

/** Children one by one: a call with a hundred thousand arguments would exhaust the stack. */
function fill(element: HTMLElement, children: readonly Child[]): void {
  for (const child of children) element.append(child);
}

function make<Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  children: readonly Child[] | string,
): HTMLElementTagNameMap[Name] {
  const element = document.createElement(name);
  fill(element, typeof children === 'string' ? [children] : children);
  return element;
}

function found<Type extends HTMLElement>(id: string): Type {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`The page has no element ${id}.`);
  return element as Type;
}

const input = found<HTMLInputElement>('file');
const output = found('output');
const status = found('status');
const closing = found('close');

// --- the words of a section ----------------------------------------------------------------------

function styled(piece: Extract<Inline, { kind: 'text' }>): Child {
  let node: Child = piece.text;
  for (const style of piece.styles) {
    const element: HTMLElement = make(STYLES[style], [node]);
    if (style === 'underline') element.className = 'underline';
    node = element;
  }
  if (piece.revised === null) return node;
  return make(piece.revised === 'delete' ? 'del' : 'ins', [node]);
}

function inline(content: readonly Inline[]): Child[] {
  return content.map((piece) => {
    if (piece.kind === 'break') return make('br', []);
    if (piece.kind === 'footnoteRef') return make('sup', `[${piece.number ?? '?'}]`);
    return styled(piece);
  });
}

function captioned(caption: readonly Inline[]): HTMLElement[] {
  if (caption.length === 0) return [];
  const element = make('p', inline(caption));
  element.className = 'caption';
  return [element];
}

/** A row as it is, or cut: a browser takes minutes over a row of a hundred thousand cells. */
function shortRows(row: Row): Row[] {
  if (row.length <= MOST_CELLS) return [row];
  return [row.slice(0, MOST_CELLS), ...shortRows(row.slice(MOST_CELLS))];
}

/** Places in tables that the cells of the record cover so far. */
let spanArea = 0;

function rows(name: 'thead' | 'tbody' | 'tfoot', list: readonly Row[]): HTMLElement[] {
  if (list.length === 0) return [];
  const made = list.flatMap(shortRows).map((row) =>
    make(
      'tr',
      row.map((cell) => {
        const element = make(cell.header ? 'th' : 'td', blocks(cell.content));
        spanArea += cell.columnSpan * cell.rowSpan;
        if (spanArea <= MOST_SPAN_AREA) {
          element.colSpan = cell.columnSpan;
          element.rowSpan = cell.rowSpan;
        }
        return element;
      }),
    ),
  );
  return [make(name, made)];
}

function table(block: Extract<Block, { kind: 'table' }>): HTMLElement {
  const element = make('table', [
    ...(block.caption.length > 0 ? [make('caption', inline(block.caption))] : []),
    ...rows('thead', block.head),
    ...rows('tbody', block.body),
    ...rows('tfoot', block.foot),
  ]);
  const frame = make('div', [element]);
  frame.className = 'table';
  // A frame that scrolls has to be reachable by keyboard.
  frame.tabIndex = 0;
  return frame;
}

function block(one: Block): HTMLElement[] {
  if (one.kind === 'paragraph') {
    // A paragraph of its own only when it has words, so that cells stay small.
    return [...captioned(one.caption), make('div', inline(one.content))];
  }
  if (one.kind === 'list') {
    const items = one.items.map((item) => make('li', blocks(item)));
    return [...captioned(one.caption), make(one.ordered ? 'ol' : 'ul', items)];
  }
  if (one.kind === 'footnote') {
    return [make('aside', [make('sup', `[${one.number}]`), ...blocks(one.content)])];
  }
  return [table(one)];
}

function blocks(list: readonly Block[]): HTMLElement[] {
  return list.flatMap(block);
}

// --- the record ----------------------------------------------------------------------------------

function notices(list: readonly Notice[]): HTMLElement[] {
  return list.map((notice) => {
    const element = make('p', [make('strong', `${KINDS[notice.kind]}: `), notice.message]);
    element.className = 'note';
    return element;
  });
}

interface Listed {
  list: HTMLElement;
  count: number;
}

function heading(level: number, title: string): HTMLElement {
  return make((['h3', 'h4', 'h5', 'h6'] as const)[level] ?? 'h6', title);
}

function sectionView(section: Section, level: number, listed: Listed): HTMLElement {
  listed.count += 1;
  const id = `section-${listed.count}`;
  const title = section.title ?? section.code?.text ?? 'Section without a title';
  const link = make('a', title);
  link.href = `#${id}`;
  listed.list.append(make('li', [link]));
  const element = make('section', [
    heading(level, title),
    ...blocks(section.content),
    ...notices(section.notices),
  ]);
  element.id = id;
  for (const inner of section.sections) element.append(sectionView(inner, level + 1, listed));
  return element;
}

function headerView(record: ClinicalDocument): HTMLElement[] {
  const fields = headerFields(record).flatMap(([label, value]) => [
    make('dt', label),
    make('dd', value),
  ]);
  const attached = record.attached?.text;
  return [
    make('h2', record.title ?? 'Health record'),
    make('dl', fields),
    ...notices(record.notices),
    ...(attached ? [make('pre', attached)] : []),
  ];
}

function checkView(record: ClinicalDocument): HTMLElement {
  const { checked, findings } = checkDocument(record);
  const title = make('h2', 'Check');
  title.id = 'check-title';
  const element = make('section', [title]);
  element.className = 'check';
  element.setAttribute('aria-labelledby', title.id);
  if (checked.length === 0) {
    element.append(
      make(
        'p',
        'This record names no C-CDA R2.1 template with rules here, so nothing was checked.',
      ),
    );
  } else {
    const count = findings.length === 0 ? 'Nothing found' : `Findings: ${findings.length}`;
    element.append(make('p', `${count}. Templates checked: ${checked.length}.`));
    if (!wholeChecked({ checked, findings })) element.append(make('p', ONLY_SECTIONS));
  }
  const listed = findings
    .slice(0, MOST_FINDINGS)
    .map((one) =>
      make('li', `Line ${one.line}, column ${one.column}: ${one.message} (rule ${one.rule})`),
    );
  if (listed.length > 0) element.append(make('ul', listed));
  if (findings.length > MOST_FINDINGS) {
    element.append(make('p', `Only the first ${MOST_FINDINGS} findings are listed here.`));
  }
  element.append(
    make(
      'p',
      "A basic check against HL7's rules for documents and sections of C-CDA R2.1. It is not a certification and not medical advice, and coded entries are not checked.",
    ),
  );
  return element;
}

// --- opening and closing -------------------------------------------------------------------------

function clear(): void {
  output.replaceChildren();
  status.textContent = '';
  closing.hidden = true;
}

function show(record: ClinicalDocument): void {
  spanArea = 0;
  const listed: Listed = { list: make('ul', []), count: 0 };
  const article = make('article', headerView(record));
  article.setAttribute('aria-label', 'Health record');
  for (const section of record.sections) article.append(sectionView(section, 0, listed));
  const navigation = make('nav', [make('h2', 'Sections'), listed.list]);
  navigation.setAttribute('aria-label', 'Sections');
  clear();
  output.append(...(listed.count > 0 ? [navigation] : []), article, checkView(record));
  const sections = `${listed.count} section${listed.count === 1 ? '' : 's'}`;
  // One line with our own words: a direction character in the title must not turn them around.
  status.textContent = `${clean(record.title ?? 'Health record')}: ${sections}, shown below.`;
  closing.hidden = false;
}

function refuse(reason: string): void {
  clear();
  const message = make('p', [make('strong', 'This file cannot be read. '), reason]);
  message.className = 'problem';
  message.setAttribute('role', 'alert');
  output.append(message);
}

function open(content: string | Uint8Array): void {
  try {
    show(readDocument(content));
  } catch (error) {
    if (error instanceof ReadError) {
      refuse(`Line ${error.line}, column ${error.column}: ${error.message}`);
    } else refuse('Something went wrong while reading it.');
  }
}

/** Counts what was asked for, so that a slow file never replaces a newer one. */
let asked = 0;

async function openFile(file: File): Promise<void> {
  asked += 1;
  const mine = asked;
  clear();
  status.textContent = 'Reading the file.';
  if (file.size > LIMITS.size) {
    refuse(`It is larger than ${LIMITS.size} bytes.`);
    return;
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (mine === asked) open(bytes);
  } catch {
    if (mine === asked) refuse('The browser could not open it.');
  }
}

input.addEventListener('change', () => {
  const file = input.files?.[0];
  input.value = '';
  if (file) void openFile(file);
});

found('example').addEventListener('click', () => {
  asked += 1;
  open(example);
});

closing.addEventListener('click', () => {
  asked += 1;
  clear();
  status.textContent = 'The record is closed. Nothing of it is kept.';
  input.focus();
});

document.addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dropping');
});
document.addEventListener('dragleave', (event) => {
  if (event.relatedTarget === null) document.body.classList.remove('dropping');
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  const file = event.dataTransfer?.files[0];
  if (file) void openFile(file);
});
