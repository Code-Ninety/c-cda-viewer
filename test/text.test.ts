// The record as plain text, word for word: what a reader of the terminal sees.
import { expect, test } from 'vitest';
import { readDocument, toText } from '../src/index.ts';
import { record, sections } from './support.ts';

const lines = (inside: string) =>
  toText(readDocument(sections(`<title>T</title><text>${inside}</text>`)))
    .split('== T ==\n')[1]
    ?.split('\n')
    .slice(0, -1);

test('a whole record', () => {
  const file = record(`<code code="34133-9" displayName="Summary"/><title>Visit</title>
<effectiveTime value="20240229"/><confidentialityCode code="N"/>
<recordTarget><patientRole><id extension="7" root="1.2"/><addr><city>Oslo</city></addr><addr/>
  <telecom value="tel:1"/><telecom value="mailto:a@example.com"/>
  <patient><name><given>Ada</given> <family>Ek</family></name><name>A. Ek</name>
    <administrativeGenderCode code="F" displayName="Female"/><birthTime value="1980"/>
    <raceCode code="r" displayName="White"/><ethnicGroupCode code="e" displayName="Other"/>
    <languageCommunication><languageCode code="nb"/></languageCommunication>
    <languageCommunication><languageCode code="en"/></languageCommunication></patient></patientRole></recordTarget>
<author><time value="202403"/><assignedAuthor><assignedPerson><name>Dr. Vik</name></assignedPerson>
  <representedOrganization><name>Clinic</name></representedOrganization></assignedAuthor></author>
<author><assignedAuthor><representedOrganization><name>Lab</name></representedOrganization></assignedAuthor></author>
<author><time value="2024"/><assignedAuthor/></author>
<author/>
<custodian><assignedCustodian><representedCustodianOrganization><name>Archive</name></representedCustodianOrganization></assignedCustodian></custodian>
<component><structuredBody>
<component><section><title>Outer</title><text>a<br/>b</text>
  <component><section><title>Inner</title><text>c</text></section></component></section></component>
<component><section><text>d</text></section></component>
</structuredBody></component>`);
  expect(toText(readDocument(file))).toBe(`Visit
Type: Summary
Date: February 29, 2024
Confidentiality: N
Patient: Ada Ek, A. Ek
Born: 1980
Gender: Female
Race: White
Ethnic group: Other
Language: nb, en
Address: Oslo
Contact: 1, a@example.com
Identifier: 7 (1.2)
Author: Dr. Vik, Clinic (March 2024)
Author: Lab
Kept by: Archive

== Outer ==
a
b

=== Inner ===
c

== Section without a title ==
d
(!) This section has no title.
`);
});

test('an attached text stands after the header, and a missing title is named', () => {
  const file = record('<component><nonXMLBody><text>note\n  two</text></nonXMLBody></component>');
  expect(toText(readDocument(file))).toBe(`Health record
(!) The record has no title.
(!) The record has no date.
(!) The record does not name the patient.
(!) The record does not name an author.
(!) The record does not name the organization that keeps it.

note
  two
`);
});

test('the lines around a heading stop growing in deep sections', () => {
  const open = '<component><section><title>x</title><text>y</text>'.repeat(12);
  const file = record(
    `<component><structuredBody>${open}${'</section></component>'.repeat(12)}</structuredBody></component>`,
  );
  const headings = toText(readDocument(file))
    .split('\n')
    .filter((one) => one.includes(' x '));
  expect(headings.map((one) => one.indexOf(' '))).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10]);
});

test('footnotes, and lists and cells with more than one line', () => {
  expect(
    lines('a<footnoteRef IDREF="f"/><footnote ID="f"><paragraph>b</paragraph>c</footnote>'),
  ).toEqual(['a[1]', '[1]. b', 'c']);
  expect(lines('<footnote/>')?.[0]).toBe('[1]. ');
  expect(lines('<list><item>a<br/>b</item><item/></list>')).toEqual(['  - a', '  b', '  -']);
  expect(lines('<table><tr><td><paragraph>a</paragraph>b</td><td>c</td></tr></table>')?.[0]).toBe(
    'a b | c',
  );
});

test('columns stay in line below cells that span', () => {
  expect(
    lines(`<table><tr><td>a</td><td rowspan="3">b</td></tr><tr/><tr><td>c</td></tr>
      <tr><td>d</td><td>e</td></tr></table>`),
  ).toEqual(['a | b', '', 'c | (as above)', 'd | e']);
  expect(
    lines(`<table><tr><td rowspan="2">a</td><td rowspan="2">b</td><td>c</td></tr>
      <tr><td>d</td></tr><tr><td>e</td></tr></table>`),
  ).toEqual(['a | b | c', '(as above) | (as above) | d', 'e']);
  const wide = lines('<table><tr><td colspan="1000">a</td><td>b</td></tr></table>')?.[0];
  expect(wide?.split(' | ')).toEqual(['a', ...Array(19).fill(''), 'b']);
});
