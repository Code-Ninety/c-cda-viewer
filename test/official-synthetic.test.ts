// Small records made by key/synthetic.py: they break the rules that no official sample breaks.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkDocument } from '../src/core/check.ts';
import { readDocument } from '../src/core/document.ts';
import rules from '../src/core/rules.json' with { type: 'json' };
import type { Failure } from './support.ts';

const records = JSON.parse(readFileSync('test/official/synthetic.json', 'utf8')) as {
  text: string;
  failures: Failure[];
}[];

test('the same answer as HL7 Schematron for every small record', () => {
  for (const { text, failures } of records) {
    const { findings } = checkDocument(readDocument(text));
    const found = new Set(findings.map(({ path, rule }) => `${path} ${rule}`));
    expect([...found].sort(), text).toEqual(failures.map((one) => one.join(' ')).sort());
  }
});

test('they break every rule there is', () => {
  const broken = new Set(records.flatMap(({ failures }) => failures.map(([, rule]) => rule)));
  expect(Object.keys(rules.rules).filter((rule) => !broken.has(rule))).toEqual([]);
});

/** One sentence for every form a rule can take, and for none and too many. */
const SENTENCES: [rule: string, message: string][] = [
  ['81-7713', 'section must have exactly one text, but has none.'],
  ['81-14758', 'section must have a code with code="51848-0".'],
  ['81-14757', 'section must have exactly one code, but has 2.'],
  [
    '81-7711',
    'section must name the template 2.16.840.1.113883.10.20.22.2.8 exactly once, but names it 2 times.',
  ],
  ['81-8530', 'section must have at least one entry, but has none.'],
  [
    '81-15458',
    'entry must have exactly one act of template (2.16.840.1.113883.10.20.6.2.6), but has none.',
  ],
  [
    '81-15458',
    'entry must have exactly one act of template (2.16.840.1.113883.10.20.6.2.6), but has 2.',
  ],
  [
    '1098-7572-c',
    'section must have at least one entry with a Medication Activity (2.16.840.1.113883.10.20.22.4.16, 2014-06-09), or a nullFlavor and no entry.',
  ],
  [
    '1098-31227-c',
    'section must have at least one entry with an Outcome Observation (2.16.840.1.113883.10.20.22.4.144), or a nullFlavor and no entry.',
  ],
  [
    '1098-15499',
    'entry must have exactly one Medication Activity (2.16.840.1.113883.10.20.22.4.16, 2014-06-09), but has none.',
  ],
  [
    '1098-15499',
    'entry must have exactly one Medication Activity (2.16.840.1.113883.10.20.22.4.16, 2014-06-09), but has 2.',
  ],
  ['1098-31140', 'section must have a code with a codeSystem.'],
  [
    '1198-32749',
    'code must have exactly one translation with code="42347-5" and codeSystem="2.16.840.1.113883.6.1", but has none.',
  ],
  [
    '1198-15356',
    'section must have a code with code="11535-2" and codeSystem="2.16.840.1.113883.6.1".',
  ],
  ['1198-5267', 'recordTarget must have exactly one patientRole, but has 3.'],
  ['1198-5280', 'recordTarget/patientRole must have at least one telecom, but has none.'],
  ['1198-5298', 'recordTarget/patientRole/patient must have exactly one birthTime, but has none.'],
  ['1198-5442', 'dataEnterer must have exactly one assignedEntity, but has 2.'],
  ['1198-5443', 'dataEnterer/assignedEntity must have at least one id, but has none.'],
  ['1198-5469', 'dataEnterer/assignedEntity must have exactly one assignedPerson, but has none.'],
  ['1198-16791', 'ClinicalDocument must have exactly one realmCode with code="US", but has none.'],
  [
    '1198-5284-c',
    'There must be at least as many recordTarget/patientRole/patient/name as recordTarget/patientRole/patient, but there are 0 and 5.',
  ],
  ['1198-5445-c', 'There must be as many author/time as author, but there are 0 and 2.'],
  ['1198-16791', 'ClinicalDocument must have exactly one realmCode with code="US", but has 2.'],
  ['1198-5584', 'ClinicalDocument must have a legalAuthenticator/signatureCode with code="S".'],
  ['1198-16788', 'ClinicalDocument must have an author/assignedAuthor/code with a code.'],
  [
    '1198-31347-c',
    'ClinicalDocument must have at least one recordTarget/patientRole/patient/raceCode, but has none.',
  ],
  [
    '1198-28755',
    'structuredBody must have exactly one Health Concerns Section (2.16.840.1.113883.10.20.22.2.58, 2015-08-01), but has none.',
  ],
  [
    '1198-28761',
    'structuredBody must have exactly one Goals Section (2.16.840.1.113883.10.20.22.2.60), but has none.',
  ],
  ['1198-8453', 'ClinicalDocument must have a documentationOf/serviceEvent with classCode="PCPR".'],
  [
    '1198-30687',
    'structuredBody must have exactly one Social History Section (2.16.840.1.113883.10.20.22.2.17, 2015-08-01), but has 2.',
  ],
  ['1198-31574', 'documentationOf/serviceEvent must have a performer with typeCode="PRF".'],
  [
    '1198-8513-c',
    'ClinicalDocument must have at least one documentationOf/serviceEvent/effectiveTime/low, but has none.',
  ],
  ['1198-32413', 'ClinicalDocument must have an authorization with typeCode="AUTH".'],
  ['1198-8510', 'ClinicalDocument must have at least one serviceEvent, but has none.'],
  [
    '1198-30498',
    'structuredBody must have exactly one Procedure Description Section (2.16.840.1.113883.10.20.22.2.27), but has 2.',
  ],
  ['1198-28704', 'ClinicalDocument must have a participant with a typeCode.'],
];

test('every form of rule has its sentence', () => {
  const said = new Set(
    records.flatMap(({ text }) =>
      checkDocument(readDocument(text)).findings.map(({ rule, message }) => `${rule} ${message}`),
    ),
  );
  const missing = SENTENCES.filter(([rule, message]) => !said.has(`${rule} ${message}`));
  expect(missing).toEqual([]);
});
