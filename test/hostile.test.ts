// A record can come from anyone. Whatever it holds must come out as plain words or not at all.
import { describe, expect, test } from 'vitest';
import * as library from '../src/index.ts';
import { sections } from './support.ts';

const { checkDocument, LIMITS, ReadError, readDocument, toText } = library;

test('the public interface is these names and no more', () => {
  expect(Object.keys(library).sort()).toEqual([
    'LIMITS',
    'ReadError',
    'checkDocument',
    'readDocument',
    'toText',
  ]);
});

function code(input: string | Uint8Array): string {
  try {
    readDocument(input);
    return 'read';
  } catch (error) {
    if (error instanceof ReadError) return error.code;
    throw error;
  }
}

describe('entities', () => {
  const inside = '<ClinicalDocument xmlns="urn:hl7-org:v3"><title>&x;</title></ClinicalDocument>';
  test.each([
    ['a file of this computer', '<!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]>'],
    ['an address', '<!DOCTYPE d [<!ENTITY x SYSTEM "http://169.254.169.254/">]>'],
    ['a parameter entity', '<!DOCTYPE d [<!ENTITY % p SYSTEM "http://example.com/x.dtd"> %p;]>'],
    ['an outside DTD', '<!DOCTYPE d PUBLIC "-//x" "http://example.com/x.dtd">'],
    [
      'a billion laughs',
      `<!DOCTYPE d [<!ENTITY a "ha">${Array.from({ length: 30 }, (_, i) => `<!ENTITY a${i} "&a;&a;">`).join('')}]>`,
    ],
  ])('%s', (_, before) => {
    expect(code(before + inside)).toBe('doctype');
    expect(code(`<?xml version="1.0"?><!-- x -->\n${before}${inside}`)).toBe('doctype');
  });
  test('without a declaration', () => expect(code(inside)).toBe('entity'));
});

test('script and addresses in a section are words, and said', () => {
  const [section] = readDocument(
    sections(
      '<title>&lt;img src=x onerror=alert(1)&gt;</title><text><linkHtml href="javascript:alert(1)">x</linkHtml><iframe src="https://example.com"/><script>alert(1)</script></text>',
    ),
  ).sections;
  expect(section?.title).toBe('<img src=x onerror=alert(1)>');
  expect(JSON.stringify(section?.content)).not.toMatch(/javascript:|example\.com|"(?:href|src)"/u);
  expect(section?.notices.filter(({ kind }) => kind === 'notShown')).toHaveLength(3);
});

test('names from the file never become names in the program', () => {
  const document = readDocument(
    sections(
      '<templateId root="__proto__" extension="constructor"/><code code="toString"/><title>T</title><text><table><tr><td ID="__proto__">a</td></tr></table></text><entry><act><text><reference value="#constructor"/></text></act></entry>',
    ),
  );
  expect(document.sections[0]?.notices).toMatchObject([{ kind: 'brokenReference' }]);
  expect(checkDocument(document).checked).toEqual([]);
  expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
});

test('the largest nesting that is read goes through every step', () => {
  const levels = LIMITS.depth - 6; // what stands around it in the file
  const text = `${'<content>'.repeat(levels)}deep${'</content>'.repeat(levels)}`;
  const document = readDocument(sections(`<title>T</title><text>${text}</text>`));
  expect(toText(document)).toContain('deep');
  expect(code(sections(`<text>${'<content>'.repeat(LIMITS.depth)}`))).toBe('limit');
});

test('one long section is read, checked and written in time, and time grows evenly', {
  retry: 2,
}, () => {
  const row = '<tr><td>Atenolol 25 MG Oral Tablet</td><td>1 every 12 hours</td></tr>';
  const time = (rows: number) => {
    const file = sections(`<title>T</title><text><table>${row.repeat(rows)}</table></text>`);
    let best = Number.POSITIVE_INFINITY;
    for (let round = 0; round < 3; round += 1) {
      const start = performance.now();
      const document = readDocument(file);
      checkDocument(document);
      toText(document);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };
  time(500);
  const [one, eight] = [time(4000), time(32_000)];
  expect(eight).toBeLessThan(Math.max(one, 4) * 24);
  expect(eight).toBeLessThan(40_000);
});

test('many references and many identifiers together stay fast', () => {
  const n = 20_000;
  const cells = Array.from({ length: n }, (_, i) => `<content ID="a${i}">x</content>`).join('');
  const entries = Array.from(
    { length: n },
    (_, i) => `<entry><act><text><reference value="#a${i}"/></text></act></entry>`,
  ).join('');
  const start = performance.now();
  const [section] = readDocument(
    sections(`<title>T</title><text>${cells}</text>${entries}`),
  ).sections;
  expect(section?.notices).toEqual([]);
  expect(performance.now() - start).toBeLessThan(40_000);
});

test('a style named a million times is one style', () => {
  const [section] = readDocument(
    sections(`<text><content styleCode="${'Bold '.repeat(1_000_000)}">x</content></text>`),
  ).sections;
  expect(section?.content).toEqual([
    {
      kind: 'paragraph',
      caption: [],
      content: [{ kind: 'text', text: 'x', styles: ['bold'], revised: null }],
    },
  ]);
});

test('no value from the file starts a line of its own', () => {
  const document = readDocument(
    sections(
      '<code code="1" displayName="Plan&#10;== Fake =="/><text><linkHtml href="a&#10;(!) Fake&#9;x">a</linkHtml></text>',
    ).replace('<component>', '<effectiveTime value="2013&#10;(!) Fake"/><component>'),
  );
  const all = [...document.notices, ...(document.sections[0]?.notices ?? [])];
  expect(all.filter(({ message }) => /[\n\t]/u.test(message))).toEqual([]);
  expect(toText(document)).not.toMatch(/^(?:\(!\)|== )?\s*Fake/mu);
});

describe('limits', () => {
  const deep = `<ClinicalDocument xmlns="urn:hl7-org:v3">${'<a>'.repeat(300)}${'</a>'.repeat(300)}</ClinicalDocument>`;
  test('one limit can be changed, and the others stay', () => {
    expect(() => readDocument(deep, { size: 1_000_000 })).toThrow('too deep');
    expect(() => readDocument(deep, {})).toThrow('too deep');
    expect(readDocument(deep, { depth: 400 }).root.name).toBe('ClinicalDocument');
  });
  test('nobody can change them for everyone', () => {
    expect(Object.isFrozen(LIMITS)).toBe(true);
  });
});
