import { describe, expect, test } from 'vitest';
import { checkDocument } from '../src/core/check.ts';
import { readDocument } from '../src/core/document.ts';
import { record, sample, sections } from './support.ts';

const HEADER = '<templateId root="2.16.840.1.113883.10.20.22.1.1" extension="2015-08-01"/>';
const check = (text: string | Uint8Array) => checkDocument(readDocument(text));

test('a document without a template we know is not checked, and the report says so', () => {
  expect(check(record('<title>x</title>'))).toEqual({ checked: [], findings: [] });
});

test('names what it checked and what it found, with place, path and rule', () => {
  const { checked, findings } = check(record(`\n${HEADER}`));
  expect(checked).toEqual([
    {
      root: '2.16.840.1.113883.10.20.22.1.1',
      extension: '2015-08-01',
      name: 'US Realm Header',
      path: '/ClinicalDocument',
    },
  ]);
  const title = findings.find(({ rule }) => rule === '1198-5254');
  expect(title).toEqual({
    rule: '1198-5254',
    path: '/ClinicalDocument',
    line: 1,
    column: 1,
    message: 'ClinicalDocument must have exactly one title, but has none.',
  });
});

test('a rule is reported once, also when two templates share it', () => {
  const { findings } = check(sample('onc-nt-ccds-sample1-r21-v4'));
  const keys = findings.map(({ path, rule }) => `${path} ${rule}`);
  expect(new Set(keys).size).toBe(keys.length);
  expect(findings.map(({ line }) => line)).toEqual(
    findings.map(({ line }) => line).sort((a, b) => a - b),
  );
});

describe('messages say what to do', () => {
  const message = (text: string, rule: string) =>
    check(text).findings.find((one) => one.rule === rule)?.message;
  test('a required section', () => {
    const ccd = '<templateId root="2.16.840.1.113883.10.20.22.1.2" extension="2015-08-01"/>';
    const body = sections('').replace('<component>', `${ccd}<component>`);
    expect(message(body, '1198-30661')).toBe(
      'structuredBody must have exactly one Allergies and Intolerances Section (2.16.840.1.113883.10.20.22.2.6.1, 2015-08-01), but has none.',
    );
  });
  test('a fixed code', () => {
    const ccd = '<templateId root="2.16.840.1.113883.10.20.22.1.2" extension="2015-08-01"/>';
    expect(message(record(`${ccd}<code code="1"/>`), '1198-17181')).toBe(
      'ClinicalDocument must have a code with code="34133-9".',
    );
  });
  test('a component is named when there is nothing else to name', () => {
    const ccd = '<templateId root="2.16.840.1.113883.10.20.22.1.2" extension="2015-08-01"/>';
    expect(message(record(`${ccd}<component/>`), '1198-30660')).toBe(
      'component must have exactly one structuredBody, but has none.',
    );
  });
  test('an element deeper down', () => {
    const target = '<recordTarget><patientRole/></recordTarget>';
    expect(message(record(HEADER + target), '1198-5280')).toBe(
      'recordTarget/patientRole must have at least one telecom, but has none.',
    );
  });
  test('every message of the official samples is one plain sentence', () => {
    for (const { message: text } of check(sample('onc-nt-ccds-sample1-r21-v4')).findings) {
      expect(text).toMatch(/^[A-Za-z][^\n]*\.$/u);
      expect(text).not.toMatch(/undefined|\bnull\b|\[object/u);
    }
  });
});

test('an entry counts when it holds exactly one of what the rule names', () => {
  const observation =
    '<observation><templateId root="2.16.840.1.113883.10.20.22.4.144"/></observation>';
  const rules = (...entries: string[]) =>
    check(
      sections(
        `<templateId root="2.16.840.1.113883.10.20.22.2.61"/>${entries.map((one) => `<entry>${one}</entry>`).join('')}`,
      ),
    ).findings.map(({ rule }) => rule);
  expect(rules(observation)).not.toContain('1098-31227-c');
  expect(rules(observation, observation)).not.toContain('1098-31227-c');
  expect(rules(observation + observation)).toContain('1098-31227-c');
  expect(rules('')).toContain('1098-31227-c');
});

test('a further race needs a first one', () => {
  const race = (first: string) =>
    record(
      `${HEADER}<recordTarget><patientRole><patient>${first}<sdtc:raceCode code="2"/></patient></patientRole></recordTarget>`,
    );
  const rules = (text: string) => check(text).findings.map(({ rule }) => rule);
  expect(rules(race(''))).toContain('1198-31347-c');
  expect(rules(race('<raceCode code="1"/>'))).not.toContain('1198-31347-c');
});

test('an element of another namespace does not count', () => {
  const other = record(`${HEADER}<x:title xmlns:x="urn:other">x</x:title>`);
  expect(check(other).findings.map(({ rule }) => rule)).toContain('1198-5254');
});

test('a nullFlavor and an entry together are told as what they are', () => {
  const { findings } = check(
    sections('<templateId root="2.16.840.1.113883.10.20.22.2.61"/><entry/>').replace(
      '<section>',
      '<section nullFlavor="NI">',
    ),
  );
  expect(findings.find(({ rule }) => rule === '1098-31227-c')?.message).toBe(
    'section has a nullFlavor, so it must have no entry, but has 1.',
  );
});

test('a template counts only as HL7 writes it', () => {
  const checked = (section: string) =>
    check(
      record(
        `<component><structuredBody><component>${section}</component></structuredBody></component>`,
      ),
    ).checked.length;
  const id = 'root="2.16.840.1.113883.10.20.22.2.61"';
  expect(checked(`<section><templateId ${id}/></section>`)).toBe(1);
  expect(checked(`<section><templateId ${id}/><templateId ${id}/></section>`)).toBe(1);
  expect(checked(`<section><templateId ${id} extension=""/></section>`)).toBe(0);
  expect(checked(`<section><templateId ${id} extension="2015-08-01"/></section>`)).toBe(0);
  expect(checked(`<section><templateId/></section>`)).toBe(0);
  expect(checked(`<section><x:templateId xmlns:x="urn:other" ${id}/></section>`)).toBe(0);
  expect(checked(`<section><id ${id}/></section>`)).toBe(0);
  expect(checked(`<x:section xmlns:x="urn:other"><templateId ${id}/></x:section>`)).toBe(0);
  expect(checked(`<observation><templateId ${id}/></observation>`)).toBe(0);
});

test('an attribute counts only on an element of HL7', () => {
  const code = 'code="48765-2"';
  const id = '<templateId root="2.16.840.1.113883.10.20.22.2.6.1" extension="2015-08-01"/>';
  const rules = (inside: string) => check(sections(id + inside)).findings.map(({ rule }) => rule);
  expect(rules(`<code ${code}/>`)).not.toContain('1198-15350');
  expect(rules(`<x:code xmlns:x="urn:other" ${code}/>`)).toContain('1198-15350');
});
