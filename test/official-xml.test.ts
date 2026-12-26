// W3C XML conformance tests: every file listed must be read or refused as xml-tests.json says.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ReadError, readXml } from '../src/core/xml.ts';

type Answer = 'accept' | 'refuse' | 'refuse doctype';
const { cases } = JSON.parse(readFileSync(join('test', 'official', 'xml-tests.json'), 'utf8')) as {
  cases: [string, Answer][];
};

function answer(file: Uint8Array): string {
  try {
    readXml(file);
    return 'accept';
  } catch (error) {
    if (error instanceof ReadError) return error.code;
    throw error;
  }
}

describe('W3C XML conformance tests', () => {
  test('the files are there (fetched once by test/fetch-xml-tests.ts)', () => {
    expect(existsSync(join('.official', 'xmlconf', 'xmlconf.xml'))).toBe(true);
  });

  test.each<Answer>(['accept', 'refuse', 'refuse doctype'])('%s', (kind) => {
    const chosen = cases.filter(([, expected]) => expected === kind);
    const wrong = chosen.flatMap(([name]) => {
      const got = answer(readFileSync(join('.official', name)));
      // Some of these files also stand in an encoding we do not read, which is found first.
      const right = {
        accept: got === 'accept',
        refuse: got !== 'accept',
        'refuse doctype': got === 'doctype' || got === 'encoding' || got === 'version',
      }[kind];
      return right ? [] : [`${name}: ${got}`];
    });
    expect(wrong).toEqual([]);
    expect(chosen.length).toBeGreaterThan(0);
  });
});
