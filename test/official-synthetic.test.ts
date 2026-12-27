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
