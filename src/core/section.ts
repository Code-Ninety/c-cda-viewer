// One section: its title, code, text and the notices about it, and the sections inside it.
import { footnoteKey, readNarrative } from './narrative.ts';
import type { Block, Notice, Section, XmlElement } from './types.ts';
import {
  absent,
  at,
  child,
  children,
  elementsOf,
  fold,
  HL7,
  leftOver,
  notice,
  nullFlavorText,
  quoted,
  readCode,
  textContent,
} from './values.ts';

/** What one walk over the whole record finds before the sections are read. */
export interface Index {
  ids: ReadonlySet<string>;
  footnotes: ReadonlyMap<string, number>;
}

export function indexOf(root: XmlElement): Index {
  const ids = new Set<string>();
  const footnotes = new Map<string, number>();
  let count = 0;
  const walk = (element: XmlElement) => {
    const id = element.attributes.get('ID');
    // Stryker disable next-line ConditionalExpression: no reference can ask for undefined.
    if (id !== undefined) ids.add(id);
    if (element.name === 'footnote' && element.namespace === HL7) {
      count += 1;
      footnotes.set(footnoteKey(element), count);
    }
    for (const one of element.children) if (typeof one !== 'string') walk(one);
  };
  walk(root);
  return { ids, footnotes };
}

export function templatesOf(element: XmlElement): Section['templates'] {
  return children(element, 'templateId').map((one) => ({
    root: one.attributes.get('root') ?? '',
    extension: one.attributes.get('extension') ?? '',
  }));
}

/** The values of the references from the text of coded entries to the text of the section. */
function references(entry: XmlElement, found: Map<string, XmlElement>): void {
  const words = entry.name === 'text' || entry.name === 'originalText';
  for (const one of elementsOf(entry)) {
    const value = one.attributes.get('value');
    if (words && one.name === 'reference' && value !== undefined && !found.has(value)) {
      found.set(value, one);
    }
    references(one, found);
  }
}

function referenceNotices(entries: XmlElement[], ids: ReadonlySet<string>): Notice[] {
  const found = new Map<string, XmlElement>();
  for (const entry of entries) references(entry, found);
  return [...found].flatMap(([value, element]) => {
    if (!value.startsWith('#')) {
      const message = `A coded entry points outside the file: ${quoted(value)}`;
      return [notice('notShown', message, element)];
    }
    if (ids.has(value.slice(1))) return [];
    const message = `A coded entry points to text that is not in the file: ${quoted(value)}`;
    return [notice('brokenReference', message, element)];
  });
}

function hasWords(blocks: readonly Block[]): boolean {
  return blocks.some((block) => {
    if (block.kind === 'footnote') return hasWords(block.content);
    if (block.kind === 'paragraph') {
      return [...block.caption, ...block.content].some((piece) => piece.kind === 'text');
    }
    if (block.caption.length > 0) return true;
    if (block.kind === 'list') return block.items.some(hasWords);
    const rows = [...block.head, ...block.body, ...block.foot];
    return rows.some((row) => row.some((cell) => hasWords(cell.content)));
  });
}

function onlyCoded(entries: number): string {
  const many = entries === 1 ? 'coded entry' : 'coded entries';
  return `This section holds ${entries} ${many} that no text describes.`;
}

function readSection(element: XmlElement, index: Index): Section {
  const heading = child(element, 'title');
  const title = heading === undefined ? '' : fold(textContent(heading));
  const texts = children(element, 'text');
  const narratives = texts.map((text) => readNarrative(text, index.footnotes));
  const content = narratives.flatMap((one) => one.content);
  const entries = children(element, 'entry');
  const reason = element.attributes.get('nullFlavor');
  const notices: Notice[] = [];
  const say = (kind: Notice['kind'], message: string) => {
    notices.push(notice(kind, message, element));
  };
  if (reason !== undefined) say('noInformation', `This section: ${nullFlavorText(reason)}.`);
  else {
    if (title === '') {
      absent(notices, heading, element, 'Title of this section', 'This section has no title.');
    }
    if (!hasWords(content)) {
      absent(notices, texts[0], element, 'Text of this section', 'This section has no text.');
    }
  }
  if (!hasWords(content) && entries.length > 0) say('onlyCoded', onlyCoded(entries.length));
  for (const one of narratives.flatMap((narrative) => narrative.notices)) notices.push(one);
  for (const one of referenceNotices(entries, index.ids)) notices.push(one);
  leftOver(notices, element, 'this section', ['text', 'entry', 'component'], 'title', 'code');
  const inner = readSections(element, index, notices);
  return {
    line: element.line,
    column: element.column,
    title: title === '' ? null : title,
    code: readCode(child(element, 'code')),
    templates: templatesOf(element),
    content,
    entries: entries.length,
    sections: inner,
    notices,
  };
}

/** The sections directly below a body or a section. What stands between them is told in `notices`. */
export function readSections(parent: XmlElement, index: Index, notices: Notice[]): Section[] {
  for (const one of children(parent, 'component')) {
    leftOver(notices, one, 'a component', ['section']);
  }
  return at(parent, 'component', 'section').map((one) => readSection(one, index));
}
