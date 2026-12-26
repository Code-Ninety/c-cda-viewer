import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Block, Cell, Inline, Section, XmlElement } from '../src/core/types.ts';

/** The folder with key.json and samples/. Another one of the same form can be named. */
export const KEY_FOLDER = process.env['KEY_FOLDER'] ?? join('test', 'official');

export interface SectionKey {
  title: string | null;
  text: string[] | null;
  rows: number;
  cells: number;
  items: number;
}
export type Failure = [path: string, rule: string];
export interface SampleKey {
  name: string;
  source: string;
  sha256: string;
  wellFormed: boolean;
  clinicalDocument?: boolean;
  tree?: { elements: number; attributes: number; text: string; names: string };
  sections?: SectionKey[];
  failures?: Failure[];
}
export interface WreckedKey {
  sample: string;
  from: number;
  to: number;
  instead: string;
  failures: Failure[];
}

export const key = JSON.parse(readFileSync(join(KEY_FOLDER, 'key.json'), 'utf8')) as {
  samples: SampleKey[];
  wrecked: WreckedKey[];
};

export function sample(name: string): Buffer {
  return readFileSync(join(KEY_FOLDER, 'samples', `${name}.xml`));
}

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** A small record around a body or a header. */
export function record(inside: string, before = ''): string {
  return `${before}<ClinicalDocument xmlns="urn:hl7-org:v3" xmlns:sdtc="urn:hl7-org:sdtc">${inside}</ClinicalDocument>`;
}

export function sections(...inside: string[]): string {
  const all = inside.map((one) => `<component><section>${one}</section></component>`).join('');
  return record(`<component><structuredBody>${all}</structuredBody></component>`);
}

/** Sections in the order of the document, inner ones after their outer one. */
export function flat(list: readonly Section[]): Section[] {
  return list.flatMap((section) => [section, ...flat(section.sections)]);
}

/** Text in pieces, cut at every block and line break, blanks folded: the form of the key. */
export function pieces(blocks: readonly Block[]): string[] {
  return raw(blocks)
    .map((piece) => piece.replace(/[ \t\r\n\u00a0]+/gu, ' ').replace(/^ | $/gu, ''))
    .filter((piece) => piece !== '');
}

function raw(blocks: readonly Block[]): string[] {
  return blocks.flatMap((block) => {
    if (block.kind === 'paragraph') return [...line(block.caption), ...line(block.content)];
    if (block.kind === 'footnote') {
      const [first = '', ...rest] = raw(block.content).filter((piece) => piece !== '');
      return [`[${block.number}]. ${first}`, ...rest];
    }
    if (block.kind === 'list') return [...line(block.caption), ...block.items.flatMap(raw)];
    return [...line(block.caption), ...cells(block).flatMap((cell) => raw(cell.content))];
  });
}

function line(content: readonly Inline[]): string[] {
  const all = content.map((one) => {
    if (one.kind === 'break') return '\0';
    return one.kind === 'text' ? one.text : `[${one.number ?? ''}]`;
  });
  return all.join('').split('\0');
}

function cells(block: Block): Cell[] {
  return block.kind === 'table' ? [...block.head, ...block.foot, ...block.body].flat() : [];
}

/** Rows, cells and list items, also of tables and lists inside others. */
export function count(blocks: readonly Block[]): { rows: number; cells: number; items: number } {
  const sum = { rows: 0, cells: 0, items: 0 };
  const add = (inside: readonly Block[]) => {
    const more = count(inside);
    sum.rows += more.rows;
    sum.cells += more.cells;
    sum.items += more.items;
  };
  for (const block of blocks) {
    if (block.kind === 'list') {
      sum.items += block.items.length;
      block.items.forEach(add);
    } else if (block.kind === 'footnote') {
      add(block.content);
    } else if (block.kind === 'table') {
      sum.rows += block.head.length + block.foot.length + block.body.length;
      const all = cells(block);
      sum.cells += all.length;
      for (const cell of all) add(cell.content);
    }
  }
  return sum;
}

export function elements(root: XmlElement): XmlElement[] {
  const found: XmlElement[] = [];
  const open: XmlElement[] = [root];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    found.push(next);
    const inner = next.children.filter((child) => typeof child !== 'string');
    open.push(...inner.reverse());
  }
  return found;
}

export function textOf(root: XmlElement): string {
  return root.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');
}
