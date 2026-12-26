// Official samples, whole and damaged: our check must break the same rules at the same places as
// HL7's own Schematron, for every rule in src/core/rules.json.
import { describe, expect, test } from 'vitest';
import { checkDocument } from '../src/core/check.ts';
import { readDocument } from '../src/core/document.ts';
import { type Failure, key, sample } from './support.ts';

function failures(file: Uint8Array): Failure[] {
  const { findings } = checkDocument(readDocument(file));
  return sorted(findings.map(({ path, rule }) => [path, rule]));
}
const sorted = (list: Failure[]) =>
  [...new Set(list.map((one) => one.join(' ')))].sort().map((one) => one.split(' ') as Failure);

describe('the same answer as HL7 Schematron for C-CDA R2.1', () => {
  test.each(key.samples.filter(({ clinicalDocument }) => clinicalDocument))(
    '$name',
    ({ name, failures: expected = [] }) => {
      expect(failures(sample(name))).toEqual(sorted(expected));
    },
  );

  test.each([...new Set(key.wrecked.map((one) => one.sample))])('damaged: %s', (name) => {
    const file = sample(name);
    for (const { from, to, instead, failures: expected } of key.wrecked.filter(
      (one) => one.sample === name,
    )) {
      const copy = Buffer.concat([file.subarray(0, from), Buffer.from(instead), file.subarray(to)]);
      expect(failures(copy), `bytes ${from} to ${to}`).toEqual(sorted(expected));
    }
  });
});
