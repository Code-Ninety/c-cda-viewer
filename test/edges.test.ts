// Rare forms a real file can take, each with what the reader is told.
import { describe, expect, it } from 'vitest';
import { run } from '../src/command.ts';
import { readDocument, toText } from '../src/index.ts';
import { record, sections } from './support.ts';

const read = (inside: string) => readDocument(record(inside));
const narrative = (text: string) =>
  toText(readDocument(sections(`<title>S</title><text>${text}</text>`)));
const body = (inside: string) => read(`<component><nonXMLBody>${inside}</nonXMLBody></component>`);

describe('attached files', () => {
  it('reads words without a media type as plain text', () => {
    const document = body('<text>Seen today.</text>');
    expect(document.attached?.text).toBe('Seen today.');
    expect(toText(document)).toContain('Seen today.');
  });

  it('says when there is nothing to show', () => {
    for (const inside of ['', '<text/>', '<text mediaType="application/pdf">  </text>']) {
      expect(body(inside).attached?.bytes).toBeNull();
      expect(body(inside).notices.length).toBeGreaterThan(0);
    }
  });

  it('names a file it does not open, with or without a media type', () => {
    const document = body('<text representation="B64">AAAA</text>');
    expect(document.attached?.bytes).toBe(3);
    expect(document.attached?.mediaType).toBeNull();
  });
});

describe('the header', () => {
  it('leaves out an identifier with no value and keeps one with a part', () => {
    const document = read(
      '<recordTarget><patientRole><id/><id root="1.2"/><id extension="x"/></patientRole></recordTarget>',
    );
    expect(document.patients[0]?.identifiers).toEqual([
      { root: '1.2', extension: '' },
      { root: '', extension: 'x' },
    ]);
  });

  it('takes software as an author, and leaves out what has no value', () => {
    const document = read(
      `<recordTarget><patientRole><telecom/><patient><languageCommunication><languageCode/></languageCommunication></patient></patientRole></recordTarget>
<author><assignedAuthor><assignedAuthoringDevice><softwareName>Exporter</softwareName></assignedAuthoringDevice></assignedAuthor></author>
<author><assignedAuthor><assignedAuthoringDevice><softwareName/></assignedAuthoringDevice></assignedAuthor></author>`,
    );
    expect(document.patients[0]?.telecoms).toEqual([]);
    expect(document.patients[0]?.languages).toEqual([]);
    expect(document.authors[0]?.person).toBe('Exporter');
    expect(toText(document)).toContain('Author: Exporter\n');
  });
});

describe('words in a section', () => {
  it('shows additions, footnotes and references to them', () => {
    const text = narrative(
      '<paragraph><content revised="insert">new</content><footnote ID="a">why</footnote><footnoteRef IDREF="a"/><footnoteRef IDREF="gone"/><footnoteRef/></paragraph>',
    );
    expect(text).toContain('[added: new]');
    expect(text).toContain('why');
    expect(text).toContain('[1]');
    expect(text).toContain('[?]');
  });

  it('stops indenting lists that go very deep', () => {
    const deep = `${'<list><item>in'.repeat(12)}<content> end</content>${'</item></list>'.repeat(12)}`;
    const found = narrative(deep)
      .split('\n')
      .find((one) => one.includes('end'));
    expect(found).toBe(`${' '.repeat(16)}- in end`);
  });

  it('keeps the words of an element from elsewhere', () => {
    const text = narrative('<x:list xmlns:x="urn:other">words</x:list>');
    expect(text).toContain('words');
    expect(text).toContain('(!)');
  });

  it('reads rows that another element wraps', () => {
    const text = narrative('<table><tbody><div><tr><td>a</td></tr></div></tbody></table>');
    expect(text).toContain('a');
  });

  it('names a section without a title by its code', () => {
    const coded = '<code code="1-2" displayName="Plan"/><text>a</text>';
    expect(toText(readDocument(sections(coded)))).toContain('== Plan ==');
    expect(toText(readDocument(sections('<text>a</text>')))).toContain(
      '== Section without a title ==',
    );
  });

  it('shortens a long value in a notice', () => {
    const document = read(`<effectiveTime value="${'9'.repeat(400)}"/>`);
    const message = document.notices.find((one) => one.kind === 'unreadable')?.message ?? '';
    expect(message).toContain('…');
    expect(message.length).toBeLessThan(300);
  });

  it('knows which years have a 29 February', () => {
    for (const [value, real] of [
      ['20240229', true],
      ['20000229', true],
      ['19000229', false],
      ['20230229', false],
    ] as const) {
      expect(read(`<effectiveTime value="${value}"/>`).time?.text !== value).toBe(real);
    }
  });
});

describe('the reader of XML', () => {
  const root = '<ClinicalDocument xmlns="urn:hl7-org:v3"/>';

  it('refuses a declared encoding that the bytes do not have', () => {
    const marked = Buffer.from(`\uFEFF<?xml version="1.0" encoding="ISO-8859-1"?>${root}`);
    expect(() => readDocument(marked)).toThrow();
    const ascii = `<?xml version="1.0" encoding="US-ASCII"?>${root}<!--é-->`;
    expect(() => readDocument(Buffer.from(ascii))).toThrow();
  });

  it('accepts a byte mark at the start of a string', () => {
    expect(readDocument(`\uFEFF${root}`).title).toBeNull();
  });

  it('refuses numbers beyond the last character and the prefix xmlns', () => {
    expect(() => read('<title>&#x110000;</title>')).toThrow();
    expect(() => read('<xmlns:title/>')).toThrow();
  });
});

describe('the command', () => {
  it('tells a failure that is no Error', async () => {
    let told = '';
    const code = await run(['a'], {
      version: '1',
      page: () => '',
      read: () => Promise.reject('closed'),
      out: () => undefined,
      err: (text) => {
        told += text;
      },
    });
    expect([code, told]).toEqual([2, 'a: closed\n']);
  });

  it('counts one finding and one template in the singular', async () => {
    let printed = '';
    const one = record(
      '<templateId root="2.16.840.1.113883.10.20.22.1.1" extension="2015-08-01"/>',
    );
    await run(['--check', 'a'], {
      version: '1',
      page: () => '',
      read: () => Promise.resolve(Buffer.from(one)),
      out: (text) => {
        printed += text;
      },
      err: () => undefined,
    });
    expect(printed).toMatch(/findings? in 1 template\./);
  });
});
