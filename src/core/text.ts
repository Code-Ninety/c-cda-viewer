// The record as plain text for a terminal. Nothing from the file can steer it.
import type {
  Block,
  ClinicalDocument,
  Inline,
  Notice,
  Patient,
  Row,
  Section,
  Time,
} from './types.ts';
import { clean, fold } from './values.ts';

const DEEPEST_INDENT = 8;
/** Columns kept in line under cells that span. More would let a small file make a huge text. */
const COLUMNS_IN_LINE = 20;

function inline(piece: Inline): string {
  if (piece.kind === 'break') return '\n';
  if (piece.kind === 'footnoteRef') return `[${piece.number ?? '?'}]`;
  if (piece.revised === 'delete') return `[deleted: ${piece.text}]`;
  return piece.revised === 'insert' ? `[added: ${piece.text}]` : piece.text;
}

function line(content: readonly Inline[]): string[] {
  return content.length === 0 ? [] : content.map(inline).join('').split('\n');
}

/** Rows with a word in the place of what a cell above or beside covers, so that columns stay in line. */
function rowsText(rows: readonly Row[]): string[] {
  /** For each column, how many more rows the cell above covers. */
  const covered = new Uint16Array(COLUMNS_IN_LINE);
  return rows.map((row) => {
    const written: string[] = [];
    const passCovered = () => {
      for (let left = covered[written.length] ?? 0; left > 0; ) {
        covered[written.length] = left - 1;
        written.push('(as above)');
        left = covered[written.length] ?? 0;
      }
    };
    for (const { content, columnSpan, rowSpan } of row) {
      passCovered();
      const end = Math.min(written.length + columnSpan, COLUMNS_IN_LINE);
      for (let column = written.length; column < end; column += 1) covered[column] = rowSpan - 1;
      written.push(blocksText(content, 0).join(' '));
      while (written.length < end) written.push('');
    }
    passCovered();
    // Stryker disable next-line EqualityOperator: nothing is kept beyond the last column.
    for (let column = written.length; column < covered.length; column += 1) {
      covered[column] = Math.max(0, (covered[column] ?? 0) - 1);
    }
    return written.join(' | ');
  });
}

function listText(block: Extract<Block, { kind: 'list' }>, level: number): string[] {
  const indent = level < DEEPEST_INDENT ? '  ' : '';
  return block.items.flatMap((item, at) => {
    const mark = block.ordered ? `${at + 1}. ` : '- ';
    const lines = blocksText(item, level + 1);
    if (item[0]?.kind === 'list') lines.unshift('');
    const [first = '', ...rest] = lines;
    return [`${indent}${mark}${first}`.trimEnd(), ...rest.map((one) => `${indent}${one}`)];
  });
}

function blockText(block: Block, level: number): string[] {
  if (block.kind === 'paragraph') return [...line(block.caption), ...line(block.content)];
  if (block.kind === 'footnote') {
    const [first = '', ...rest] = blocksText(block.content, level);
    return [`[${block.number}]. ${first}`, ...rest];
  }
  if (block.kind === 'list') return [...line(block.caption), ...listText(block, level)];
  const rows = [block.head, block.body, block.foot].flatMap(rowsText);
  return [...line(block.caption), ...rows];
}

function blocksText(blocks: readonly Block[], level: number): string[] {
  return blocks.flatMap((block) => blockText(block, level));
}

function marked(notices: readonly Notice[]): string[] {
  return notices.map(({ message }) => `(!) ${message}`);
}

/** A label and its words, as the header shows them. */
export type Field = [label: string, value: string];

function labelled(label: string, values: readonly (string | null | undefined)[]): Field[] {
  const there = values.flatMap((value) => (value ? [fold(value)] : []));
  return there.length === 0 ? [] : [[label, there.join(', ')]];
}

function patientFields(patient: Patient): Field[] {
  return [
    ...labelled('Patient', patient.names),
    ...labelled('Born', [patient.birthTime?.text]),
    ...labelled('Gender', [patient.gender?.text]),
    ...labelled('Race', [patient.race?.text]),
    ...labelled('Ethnic group', [patient.ethnicGroup?.text]),
    ...labelled('Language', patient.languages),
    ...labelled('Address', patient.addresses),
    ...labelled('Contact', patient.telecoms),
    ...labelled(
      'Identifier',
      patient.identifiers.map(({ root, extension }) => `${extension} (${root})`),
    ),
  ];
}

function dated(time: Time | null): string {
  return time === null ? '' : ` (${time.text})`;
}

/** What the header of the record says, apart from its title. */
export function headerFields(document: ClinicalDocument): Field[] {
  return [
    ...labelled('Type', [document.type?.text]),
    ...labelled('Date', [document.time?.text]),
    ...labelled('Confidentiality', [document.confidentiality?.text]),
    ...document.patients.flatMap(patientFields),
    ...document.authors.flatMap((author) => {
      const who = [author.person, author.organization].filter(Boolean).join(', ');
      return labelled('Author', [who === '' ? null : `${who}${dated(author.time)}`]);
    }),
    ...labelled('Kept by', [document.custodian]),
  ];
}

function headerText(document: ClinicalDocument): string[] {
  return [
    fold(document.title ?? 'Health record'),
    ...headerFields(document).map(([label, value]) => `${label}: ${value}`),
    ...marked(document.notices),
  ];
}

function sectionText(section: Section, level: number): string[] {
  const rule = '='.repeat(Math.min(level, DEEPEST_INDENT) + 2);
  return [
    '',
    `${rule} ${section.title ?? section.code?.text ?? 'Section without a title'} ${rule}`,
    ...blocksText(section.content, 0),
    ...marked(section.notices),
    ...section.sections.flatMap((inner) => sectionText(inner, level + 1)),
  ];
}

export function toText(document: ClinicalDocument): string {
  const attached = document.attached?.text;
  const lines = [
    ...headerText(document),
    ...(attached ? ['', attached] : []),
    ...document.sections.flatMap((section) => sectionText(section, 0)),
  ];
  return clean(`${lines.join('\n')}\n`);
}
