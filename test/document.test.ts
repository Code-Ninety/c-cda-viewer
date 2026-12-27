import { describe, expect, test } from 'vitest';
import { readDocument } from '../src/core/document.ts';
import type { ClinicalDocument } from '../src/core/types.ts';
import { ReadError } from '../src/core/xml.ts';
import { flat, pieces, record, sample, sections } from './support.ts';

const said = (document: ClinicalDocument) =>
  document.notices.map(({ kind, message }) => `${kind}: ${message}`);
const header = (inside: string) => readDocument(record(inside));

describe('the header of an official sample', () => {
  const read = () => readDocument(sample('documents-referral-note-referral-note-e56d'));
  test('says what the record is', () => {
    const document = read();
    expect(document).toMatchObject({
      title: 'Referral Note',
      type: { code: '57113-1', text: 'Referral Note' },
      time: { value: '201309210500-0800', text: 'September 21, 2013, 05:00 (UTC-08:00)' },
      confidentiality: { code: 'N', text: 'normal' },
      language: 'eng',
      attached: null,
    });
    expect(said(document)).toEqual([
      'notShown: Not shown from the patient: providerOrganization, maritalStatusCode, religiousAffiliationCode, sdtc:raceCode, guardian, birthplace.',
      'notShown: Not shown from the header: setId, versionNumber, dataEnterer, informant, informationRecipient, legalAuthenticator, authenticator, participant (2).',
    ]);
    expect(document.templates[0]).toEqual({
      root: '2.16.840.1.113883.10.20.22.1.14',
      extension: '',
    });
    expect(flat(document.sections)).toHaveLength(19);
  });
  test('says whose it is', () => {
    const document = read();
    expect(document.patients).toEqual([
      {
        names: ['Eve Betterhalf', 'Eve Everywoman'],
        identifiers: [{ root: '2.16.840.1.113883.4.1', extension: '444222222' }],
        birthTime: { value: '19750501', text: 'May 1, 1975' },
        gender: { code: 'F', system: '2.16.840.1.113883.5.1', text: 'Female' },
        race: { code: '2106-3', system: '2.16.840.1.113883.6.238', text: 'White' },
        ethnicGroup: {
          code: '2186-5',
          system: '2.16.840.1.113883.6.238',
          text: 'Not Hispanic or Latino',
        },
        languages: ['eng'],
        addresses: ['2222 Home Street, Beaverton, OR 97867, US'],
        telecoms: ['+1(555)555-2003'],
      },
    ]);
  });
  test('says who wrote it', () => {
    const document = read();
    expect(document.authors[0]).toEqual({
      person: 'Patricia Patty Primary M.D.',
      organization: null,
      time: { value: '20130311', text: 'March 11, 2013' },
    });
    expect(document.custodian).toBeTypeOf('string');
  });
});

describe('what is missing in the header', () => {
  test('an empty record says all of it', () => {
    expect(said(header(''))).toEqual([
      'missing: The record has no title.',
      'missing: The record has no date.',
      'missing: The record does not name the patient.',
      'missing: The record does not name an author.',
      'missing: The record does not name the organization that keeps it.',
      'missing: The record has no body.',
    ]);
  });
  test('a patient without name, birth date and gender', () => {
    const patient = '<recordTarget><patientRole><patient/></patientRole></recordTarget>';
    expect(said(header(patient)).filter((one) => /patient|birth|gender/u.test(one))).toEqual([
      'missing: The record does not name the patient.',
      'missing: The record gives no birth date.',
      'missing: The record gives no gender.',
    ]);
  });
  test('the reason, when the file gives one, and values that cannot be read', () => {
    const document = header(`<effectiveTime value="2013-09-21"/><recordTarget><patientRole><patient>
      <name nullFlavor="MSK"/><administrativeGenderCode nullFlavor="ASKU"/><birthTime nullFlavor="UNK"/>
      </patient></patientRole></recordTarget>`);
    expect(said(document)).toEqual(
      expect.arrayContaining([
        'unreadable: The date of the record cannot be read: "2013-09-21"',
        'noInformation: Patient name: hidden for privacy or security (MSK).',
        'noInformation: Birth date: unknown (UNK).',
        'noInformation: Gender: asked but not known (ASKU).',
      ]),
    );
    expect(document.time).toEqual({ value: '2013-09-21', text: '2013-09-21' });
    expect(document.patients[0]?.birthTime).toBeNull();
  });
  test('two patients are two', () => {
    const one = (name: string) =>
      `<recordTarget><patientRole><patient><name>${name}</name></patient></patientRole></recordTarget>`;
    expect(header(one('A') + one('B')).patients.map(({ names }) => names)).toEqual([['A'], ['B']]);
  });
});

describe('what is missing in a section', () => {
  const only = (inside: string) => {
    const [section] = readDocument(sections(inside)).sections;
    return section?.notices.map(({ kind, message }) => `${kind}: ${message}`);
  };
  const fine = '<title>Plan</title><text>Rest.</text>';
  test('nothing', () => expect(only(fine)).toEqual([]));
  test('title and text', () => {
    expect(only('')).toEqual([
      'missing: This section has no title.',
      'missing: This section has no text.',
    ]);
    expect(only('<title> </title><text> <br/> </text>')).toEqual([
      'missing: This section has no title.',
      'missing: This section has no text.',
    ]);
  });
  test('coded entries that nobody can read in the text', () => {
    expect(only('<title>Plan</title><entry><act/></entry><entry><act/></entry>')).toEqual([
      'missing: This section has no text.',
      'onlyCoded: This section holds 2 coded entries that no text describes.',
    ]);
  });
  test('the file says why', () => {
    const [section] = readDocument(
      sections('x').replace('<section>x', `<section nullFlavor="NI">${fine}`),
    ).sections;
    expect(section?.notices).toMatchObject([
      { kind: 'noInformation', message: 'This section: no information (NI).' },
    ]);
  });
  test('coded entries that point to text that is not there', () => {
    const entry = (id: string) =>
      `<entry><act><text><reference value="${id}"/></text></act></entry>`;
    expect(
      only(
        `<title>Plan</title><text ID="t"><content ID="a">x</content></text>${entry('#a')}${entry('#t')}`,
      ),
    ).toEqual([]);
    expect(only(`${fine}${entry('#gone')}`)).toEqual([
      'brokenReference: A coded entry points to text that is not in the file: "#gone"',
    ]);
    expect(only(`${fine}${entry('report.pdf')}`)).toEqual([
      'notShown: A coded entry points outside the file: "report.pdf"',
    ]);
  });
});

test('sections inside sections stay there', () => {
  const inner = '<component><section><title>Inner</title><text>b</text></section></component>';
  const document = readDocument(sections(`<title>Outer</title><text>a</text>${inner}`));
  expect(document.sections).toHaveLength(1);
  expect(flat(document.sections).map(({ title, content }) => [title, pieces(content)])).toEqual([
    ['Outer', ['a']],
    ['Inner', ['b']],
  ]);
});

test('footnotes are numbered through the whole record', () => {
  const note = (id: string) =>
    `<title>T</title><text>x<footnoteRef IDREF="${id}"/><footnote ID="${id}">${id}</footnote></text>`;
  const all = flat(readDocument(sections(note('a'), note('b'))).sections);
  expect(all.map(({ content }) => pieces(content))).toEqual([
    ['x[1]', '[1]. a'],
    ['x[2]', '[2]. b'],
  ]);
});

describe('a record that is another file in an envelope', () => {
  test('a PDF inside: kind and size, never opened', () => {
    const {
      attached,
      sections: none,
      notices,
    } = readDocument(
      sample('unstructured-cda-with-embedded-pdf-1-unstructured-document-embed-61e5'),
    );
    expect(attached).toMatchObject({ mediaType: 'application/pdf', reference: null, text: null });
    expect(attached?.bytes).toBeGreaterThan(100_000);
    expect(none).toEqual([]);
    expect(notices.at(-1)?.kind).toBe('notShown');
    expect(notices.at(-1)?.message).toMatch(
      /^The record is an attached file that is not shown here \(application\/pdf, [\d,]+ bytes\)\.$/u,
    );
  });
  test('a PDF somewhere else: its address, never fetched', () => {
    const { attached } = readDocument(
      sample('unstructured-cda-reference-pdf-unstructured-document-reference-8f92'),
    );
    expect(attached).toEqual({
      mediaType: null,
      bytes: null,
      text: null,
      reference: 'UD_sample.pdf',
    });
  });
  test('plain text inside is read, encoded or not', () => {
    const body = (attributes: string, text: string) =>
      readDocument(
        record(
          `<component><nonXMLBody><text ${attributes}>${text}</text></nonXMLBody></component>`,
        ),
      );
    const plain = body('mediaType="text/plain"', 'line 1\n  line 2');
    expect(plain.attached).toEqual({
      mediaType: 'text/plain',
      bytes: 15,
      text: 'line 1\n  line 2',
      reference: null,
    });
    expect(plain.notices.filter(({ kind }) => kind === 'notShown')).toEqual([]);
    const encoded = body('mediaType="text/plain" representation="B64"', 'ZsOkbGx0\n IGF1cw==');
    expect(encoded.attached).toMatchObject({ text: 'fällt aus', bytes: 10 });
    for (const wrong of ['***', '/w==']) {
      const broken = body('mediaType="text/plain" representation="B64"', wrong);
      expect(broken.attached?.text).toBeNull();
      expect(broken.notices.at(-1)?.kind).toBe('unreadable');
    }
  });
});

describe('what is refused', () => {
  const code = (input: string) => {
    try {
      readDocument(input);
    } catch (error) {
      if (error instanceof ReadError) return error.code;
      throw error;
    }
    return 'read';
  };
  test.each([
    ['another XML file', '<html/>'],
    ['a record without the HL7 namespace', '<ClinicalDocument/>'],
    ['a FHIR bundle in XML', '<Bundle xmlns="http://hl7.org/fhir"/>'],
  ])('%s', (_, input) => expect(code(input)).toBe('notClinicalDocument'));
  test('JSON and nothing', () => {
    expect(code('{"resourceType":"Bundle"}')).toBe('syntax');
    expect(code('')).toBe('syntax');
  });
});

test('a long section list and deep sections are read in time', () => {
  const start = performance.now();
  expect(
    readDocument(
      sections(...Array.from({ length: 20_000 }, () => '<title>T</title><text>x</text>')),
    ).sections,
  ).toHaveLength(20_000);
  const open = '<component><section>'.repeat(90);
  const close = '</section></component>'.repeat(90);
  const deep = record(`<component><structuredBody>${open}${close}</structuredBody></component>`);
  expect(flat(readDocument(deep).sections)).toHaveLength(90);
  expect(performance.now() - start).toBeLessThan(5000);
});

describe('nothing the file holds is left out in silence', () => {
  const section = (title: string) =>
    `<component><section><title>${title}</title><text>${title}</text></section></component>`;
  test('a second body, of either kind', () => {
    const body = (inside: string) => `<component>${inside}</component>`;
    const document = header(
      body(`<structuredBody>${section('A')}</structuredBody>`) +
        body(`<structuredBody>${section('B')}</structuredBody>`) +
        body('<nonXMLBody><text>third</text></nonXMLBody>'),
    );
    expect(document.sections.map(({ title }) => title)).toEqual(['A', 'B']);
    expect(document.attached?.text).toBe('third');
  });
  test('a second text of a section', () => {
    const [one] = readDocument(
      sections('<title>A</title><text>first</text><text>second</text>'),
    ).sections;
    expect(pieces(one?.content ?? [])).toEqual(['first', 'second']);
  });
  test('parts of a section that have no place in the view', () => {
    const [one] = readDocument(
      sections(
        '<templateId root="1"/><id root="1"/><title>A</title><title>B</title><text>a</text><author/><author/><subject/>',
      ),
    ).sections;
    expect(one?.notices).toMatchObject([
      { kind: 'notShown', message: 'Not shown from here: title, author (2), subject.' },
    ]);
  });
  test('what stands between bodies and sections', () => {
    const document = header(
      '<component><structuredBody><code/><component>lost<section><title>A</title><text>a</text><component><b/></component></section></component></structuredBody>loose</component><component><nonXMLBody><text>1</text></nonXMLBody></component><component><nonXMLBody/></component>',
    );
    expect(said(document).filter((one) => one.startsWith('notShown'))).toEqual([
      'notShown: Another attached file is not shown.',
      'notShown: Not shown from the body: loose text.',
      'notShown: Not shown from the body: code.',
      'notShown: Not shown from a component: loose text.',
    ]);
    expect(document.sections[0]?.notices).toMatchObject([
      { message: 'Not shown from a component: b.' },
    ]);
  });
  test('parts of the header and of the patient', () => {
    const document = header(
      '<recordTarget><patientRole><patient><guardian/></patient><providerOrganization/></patientRole></recordTarget><participant/><participant/><x:y xmlns:x="urn:other"/>',
    );
    expect(document.notices.filter(({ kind }) => kind === 'notShown')).toMatchObject([
      { message: 'Not shown from the patient: providerOrganization, guardian.' },
      { message: 'Not shown from the header: participant (2), y.' },
    ]);
  });
});

describe('the reason stands instead of "missing" wherever the file gives one', () => {
  test('in the header', () => {
    const document = header(`<recordTarget nullFlavor="MSK"/>
      <author><assignedAuthor><assignedPerson><name nullFlavor="ASKU"/></assignedPerson></assignedAuthor></author>
      <custodian><assignedCustodian><representedCustodianOrganization><name nullFlavor="UNK"/></representedCustodianOrganization></assignedCustodian></custodian>`);
    expect(said(document)).toEqual([
      'missing: The record has no title.',
      'missing: The record has no date.',
      'noInformation: Patient: hidden for privacy or security (MSK).',
      'noInformation: Author: asked but not known (ASKU).',
      'noInformation: Custodian: unknown (UNK).',
      'missing: The record has no body.',
    ]);
  });
  test('about race and ethnic group', () => {
    const document = header(
      '<recordTarget><patientRole><patient><raceCode nullFlavor="ASKU"/><ethnicGroupCode nullFlavor="NI"/></patient></patientRole></recordTarget>',
    );
    expect(said(document)).toEqual(
      expect.arrayContaining([
        'noInformation: Race: asked but not known (ASKU).',
        'noInformation: Ethnic group: no information (NI).',
      ]),
    );
  });
  test('in a section', () => {
    const [one] = readDocument(
      sections('<title nullFlavor="NI"/><text nullFlavor="MSK"/>'),
    ).sections;
    expect(one?.notices).toMatchObject([
      { kind: 'noInformation', message: 'Title of this section: no information (NI).' },
      {
        kind: 'noInformation',
        message: 'Text of this section: hidden for privacy or security (MSK).',
      },
    ]);
  });
});

test('the time of an author that cannot be read is said', () => {
  const author = (time: string) =>
    `<author>${time}<assignedAuthor><assignedPerson><name>N</name></assignedPerson></assignedAuthor></author>`;
  expect(said(header(author('<time value="2013-01-01"/>')))).toContain(
    'unreadable: The time of the author cannot be read: "2013-01-01"',
  );
  expect(said(header(author('<time value="2013"/>'))).join()).not.toContain('author');
});

describe('when a section has text', () => {
  const missing = (text: string) =>
    readDocument(sections(`<title>T</title><text>${text}</text>`)).sections[0]?.notices.some(
      ({ message }) => message === 'This section has no text.',
    );
  test.each([
    'a',
    '<br/>a',
    '<paragraph><caption>a</caption></paragraph>',
    '<footnote>a</footnote>',
    '<list><caption>a</caption></list>',
    '<list><item/><item>a</item></list>',
    '<table><tr/><tr><td/><td>a</td></tr></table>',
    '<table><tr><td>a</td><td/></tr></table>',
    '<table><thead><tr><th>a</th></tr></thead></table>',
    '<table><tfoot><tr><td>a</td></tr></tfoot></table>',
  ])('it has: %s', (text) => expect(missing(text)).toBe(false));
  test.each([
    '',
    '<footnoteRef/>',
    '<footnote/>',
    '<list/>',
    '<list><item/></list>',
    '<table><tr><td/></tr></table>',
  ])('it has none: %s', (text) => expect(missing(text)).toBe(true));
  test('one coded entry is one', () => {
    expect(readDocument(sections('<entry/>')).sections[0]?.notices.at(-1)?.message).toBe(
      'This section holds 1 coded entry that no text describes.',
    );
  });
});

test('only references from words to the text are followed', () => {
  const told = (entry: string) =>
    readDocument(
      sections(`<title>T</title><text ID="t">a</text><entry>${entry}</entry>`),
    ).sections[0]?.notices.map(({ message }) => message);
  const gone = ['A coded entry points to text that is not in the file: "#gone"'];
  expect(told('<originalText><reference value="#gone"/></originalText>')).toEqual(gone);
  expect(told('<text><reference value="#gone"/><reference value="#gone"/></text>')).toEqual(gone);
  expect(told('<value><reference value="#gone"/></value>')).toEqual([]);
  expect(told('<text><thumbnail value="#gone"/><reference/></text>')).toEqual([]);
  expect(told('<text><reference value="#undefined"/></text>')).toHaveLength(1);
});

test('templates of the document and of a section, with what they leave out', () => {
  const one = '<templateId root="1.2" extension="x"/><templateId/>';
  const document = readDocument(sections(one));
  const expected = [
    { root: '1.2', extension: 'x' },
    { root: '', extension: '' },
  ];
  expect(document.sections[0]?.templates).toEqual(expected);
  expect(header(one).templates).toEqual(expected);
});

test('footnotes without an ID have their own numbers', () => {
  const [one] = readDocument(
    sections('<text><footnote>a</footnote><footnote>b</footnote></text>'),
  ).sections;
  expect(pieces(one?.content ?? [])).toEqual(['[1]. a', '[2]. b']);
});

test('only footnotes of HL7 are counted', () => {
  const other = '<footnote xmlns="urn:other">x</footnote>';
  const [one] = readDocument(sections(`<text>${other}<footnote>a</footnote></text>`)).sections;
  expect(one?.content.at(-1)).toMatchObject({ kind: 'footnote', number: 1 });
});

describe('what is said about an attached file', () => {
  const told = (text: string) => {
    const { attached, notices } = header(`<component><nonXMLBody>${text}</nonXMLBody></component>`);
    return [attached?.bytes, notices.at(-1)?.kind, notices.at(-1)?.message];
  };
  test.each([
    [
      '<text mediaType="application/pdf"><reference value="a.pdf"/></text>',
      [null, 'notShown', 'The record is a file elsewhere that is not opened: "a.pdf"'],
    ],
    [
      '<text mediaType="application/pdf"/>',
      [
        null,
        'notShown',
        'The record is an attached file that is not shown here (application/pdf, no content).',
      ],
    ],
    [
      '<text/>',
      [
        null,
        'notShown',
        'The record is an attached file that is not shown here (no media type, no content).',
      ],
    ],
    [
      '<text representation="B64">*</text>',
      [null, 'unreadable', 'The attached file cannot be decoded.'],
    ],
    [
      '<text representation="B64">/w==</text>',
      [1, 'unreadable', 'The attached text is not UTF-8 and cannot be read.'],
    ],
    [
      '<text representation="B64" mediaType="image/png">/w==</text>',
      [
        1,
        'notShown',
        'The record is an attached file that is not shown here (image/png, 1 bytes).',
      ],
    ],
  ])('%s', (text, expected) => expect(told(text)).toEqual(expected));
  test('a reference wins over content beside it', () => {
    expect(told('<text>words<reference value="a"/></text>')[0]).toBeNull();
  });
});

describe('reasons and people in the header', () => {
  const patient = (inside: string) =>
    header(`<recordTarget><patientRole><patient>${inside}</patient></patientRole></recordTarget>`);
  test('every label', () => {
    expect(
      said(
        header(
          '<title nullFlavor="NI"/><effectiveTime nullFlavor="NI"/><component nullFlavor="NI"/>',
        ),
      ).filter((one) => one.startsWith('noInformation')),
    ).toEqual([
      'noInformation: Title: no information (NI).',
      'noInformation: Date: no information (NI).',
      'noInformation: Body: no information (NI).',
    ]);
    expect(said(patient('<birthTime value="x"/>'))).toContain(
      'unreadable: The birth date cannot be read: "x"',
    );
  });
  test('a reason is told at the place where it stands', () => {
    const { notices } = header('\n<title/>\n <effectiveTime nullFlavor="NI"/>');
    expect(notices.slice(0, 2)).toMatchObject([
      { kind: 'missing', line: 2, column: 1 },
      { kind: 'noInformation', line: 3, column: 2 },
    ]);
  });
  test('the reason of the patient stands for the name', () => {
    const document = header(
      '<recordTarget><patientRole><patient nullFlavor="MSK"/></patientRole></recordTarget>',
    );
    expect(said(document)).toContain(
      'noInformation: Patient name: hidden for privacy or security (MSK).',
    );
  });
  test('a code with words and a reason gives the words', () => {
    const { patients, notices } = patient('<raceCode nullFlavor="OTH" displayName="Sami"/>');
    expect(patients[0]?.race?.text).toBe('Sami');
    expect(notices.some(({ message }) => message.startsWith('Race'))).toBe(false);
  });
  test('nothing is told that the file does not hold', () => {
    const quiet = said(header('<recordTarget><patientRole/></recordTarget>'));
    expect(quiet.filter((one) => !one.startsWith('missing'))).toEqual([]);
    expect(said(patient('<raceCode/>')).filter((one) => !one.startsWith('missing'))).toEqual([]);
    expect(said(header('<x:title xmlns:x="urn:other"/>'))).toContain(
      'notShown: Not shown from the header: title.',
    );
  });
  test('organizations, devices and empty addresses', () => {
    const document =
      header(`<recordTarget><patientRole><addr/><addr><city>Oslo</city></addr></patientRole></recordTarget>
      <author><assignedAuthor><assignedAuthoringDevice><manufacturerModelName>M1</manufacturerModelName></assignedAuthoringDevice></assignedAuthor></author>
      <author><assignedAuthor><representedOrganization><name>Clinic</name></representedOrganization></assignedAuthor></author>`);
    expect(document.patients[0]?.addresses).toEqual(['Oslo']);
    expect(document.authors.map(({ person, organization }) => [person, organization])).toEqual([
      ['M1', null],
      [null, 'Clinic'],
    ]);
    const only = header(
      '<author><assignedAuthor><representedOrganization><name>Clinic</name></representedOrganization></assignedAuthor></author>',
    );
    expect(said(only).join()).not.toContain('author');
  });
  test('a body of its own kind does not hide that there is none', () => {
    expect(said(header('<component/>'))).toContain('missing: The record has no body.');
    expect(said(readDocument(sections(''))).join()).not.toContain('no body');
    expect(said(header('<component><nonXMLBody/></component>')).join()).not.toContain('no body');
  });
});

test('a file that is no record is refused with one sentence and its place', () => {
  expect(() => readDocument('\n <ClinicalDocument xmlns="urn:other"/>')).toThrow(
    expect.objectContaining({
      code: 'notClinicalDocument',
      message: 'This file is not a CDA record: its root is not a ClinicalDocument of HL7.',
      line: 2,
      column: 2,
    }),
  );
  expect(() => readDocument('<section xmlns="urn:hl7-org:v3"/>')).toThrow('not a CDA record');
});
