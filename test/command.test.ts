import { describe, expect, test } from 'vitest';
import { HELP, run } from '../src/command.ts';
import { readBytes } from '../src/read.ts';
import { record, sample, sections } from './support.ts';

async function command(args: string[], files: Record<string, string | Uint8Array> = {}) {
  let out = '';
  let err = '';
  const code = await run(args, {
    version: '1.2.3',
    read: async (path) => {
      const file = files[path];
      if (file === undefined) throw new Error(`ENOENT: no such file: ${path}`);
      return typeof file === 'string' ? new TextEncoder().encode(file) : file;
    },
    page: () => '<!doctype html>the page\n',
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
  });
  return { code, out, err };
}
const referral = { 'r.xml': sample('documents-referral-note-referral-note-e56d') };
const bad = { 'b.xml': sample('onc-nt-ccds-sample1-r21-v4') };

test('help and version', async () => {
  expect(await command(['--help'])).toEqual({ code: 0, out: HELP, err: '' });
  expect(await command(['--version'])).toEqual({ code: 0, out: '1.2.3\n', err: '' });
  expect(await command([])).toEqual({ code: 2, out: '', err: HELP });
  expect(HELP).toContain('Not medical advice');
  expect(HELP.split('\n').every((line) => line.length <= 80)).toBe(true);
});

test('--page writes the browser page, and nothing beside it', async () => {
  const page = { code: 0, out: '<!doctype html>the page\n', err: '' };
  expect(await command(['--page'])).toEqual(page);
  for (const args of [
    ['--page', 'r.xml'],
    ['--check', '--page'],
  ]) {
    const { code, out, err } = await command(args, referral);
    expect([code, out]).toEqual([2, '']);
    expect(err).toMatch(/^--page stands alone\.\n/u);
  }
});

describe('the record as text', () => {
  test('header, every section title, tables and lists', async () => {
    const { code, out, err } = await command(['r.xml'], referral);
    expect([code, err]).toEqual([0, '']);
    for (const words of [
      'Referral Note',
      'Eve Betterhalf',
      'May 1, 1975',
      'September 21, 2013, 05:00 (UTC-08:00)',
      'Patricia Patty Primary M.D.',
    ]) {
      expect(out).toContain(words);
    }
  });
  test('cells stand apart, items have marks, notices are marked', async () => {
    const text =
      '<title>Labs</title><text><table><tr><th>Hb</th><td>13.2</td></tr></table><list listType="ordered"><item>a</item><item>b</item></list><content revised="delete">old</content></text>';
    const { out } = await command(['x'], { x: sections(text, '<title>Plan</title>') });
    expect(out).toMatch(/^Hb \| 13\.2$/mu);
    expect(out).toMatch(/^ {2}1\. a\n {2}2\. b$/mu);
    expect(out).toContain('[deleted: old]');
    expect(out).toContain('(!) This section has no text.');
  });
  test('nothing in the file can steer the terminal', async () => {
    const file = sections('<title>a\u009B31m\u202Eb</title><text>c\u0085d\u2066e</text>');
    const { out } = await command(['x'], { x: file });
    expect(out).toContain('a\uFFFD31m\uFFFDb');
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what must not come out.
    expect(out).not.toMatch(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u);
  });
});

describe('--check', () => {
  test('one line for each finding, then what was checked', async () => {
    const { code, out } = await command(['--check', 'b.xml'], bad);
    expect(code).toBe(1);
    expect(out).toMatch(/^b\.xml:\d+:\d+: .+\. \[1198-14820\]$/mu);
    expect(out).toContain('This is a basic check, not a certification.');
  });
  test('nothing found', async () => {
    const { code, out } = await command(['--check', 'x'], {
      x: sample('onc-170-315-b1-toc-amb-rn-r21-sample2-v11'),
    });
    expect(code).toBe(0);
    expect(out).toMatch(/^x: nothing found in \d+ templates\./mu);
  });
  test('nothing to check is not a pass', async () => {
    const { code, err } = await command(['--check', 'x'], { x: record('') });
    expect(code).toBe(2);
    expect(err).toBe('x: names no C-CDA R2.1 template with rules here, so nothing was checked.\n');
  });
});

describe('--json', () => {
  test('the record, without the raw tree', async () => {
    const { out } = await command(['--json', 'r.xml'], referral);
    const [{ path, document }] = JSON.parse(out);
    expect(path).toBe('r.xml');
    expect(document.title).toBe('Referral Note');
    expect(document.sections).toHaveLength(18);
    expect(document.root).toBeUndefined();
  });
  test('nothing in it can steer the terminal, and nothing is lost', async () => {
    const { out } = await command(['--json', 'x'], { x: record('<title>a\u009B\u202Eb</title>') });
    expect(out).toContain('"title": "a\\u009b\\u202eb"');
    expect(JSON.parse(out)[0].document.title).toBe('a\u009B\u202Eb');
  });
  test('the check', async () => {
    const { code, out } = await command(['--check', '--json', 'b.xml'], bad);
    const [{ checked, findings }] = JSON.parse(out);
    expect(code).toBe(1);
    expect(checked.length).toBeGreaterThan(0);
    expect(findings[0]).toHaveProperty('rule');
  });
});

describe('what goes wrong', () => {
  test('a file that cannot be read does not stop the others', async () => {
    const { code, out, err } = await command(['gone', 'x', 'r.xml'], { ...referral, x: '<a>' });
    expect(code).toBe(2);
    expect(err).toMatch(/^gone: ENOENT.*\nx:1:4: .+\.\n$/u);
    expect(out).toContain('Referral Note');
  });
  test('an option we do not know', async () => {
    const { code, err } = await command(['--upload', 'x']);
    expect(code).toBe(2);
    expect(err).toContain('--upload');
  });
});

test('readBytes stops at the limit, before the rest is read', async () => {
  let asked = 0;
  async function* chunks() {
    for (;;) {
      asked += 1;
      yield new Uint8Array(10);
    }
  }
  await expect(readBytes(chunks(), 25)).rejects.toThrow(/larger than 25 bytes/u);
  expect(asked).toBe(3);
  async function* two() {
    yield new Uint8Array([1]);
    yield new Uint8Array([2, 3]);
  }
  expect([...(await readBytes(two(), 3))]).toEqual([1, 2, 3]);
});

describe('tables and lists as text', () => {
  const text = async (inside: string) =>
    (await command(['x'], { x: sections(`<title>T</title><text>${inside}</text>`) })).out;
  test('a value never slides under another heading', async () => {
    const out = await text(`<table><tr><th>Test</th><th>Date</th><th>Value</th></tr>
      <tr><td rowspan="2">Hb</td><td>May 1</td><td>13</td></tr><tr><td>May 2</td><td>14</td></tr>
      <tr><td colspan="2">Iron</td><td>9</td></tr></table>`);
    expect(out).toContain(
      'Test | Date | Value\nHb | May 1 | 13\n(as above) | May 2 | 14\nIron |  | 9\n',
    );
  });
  test('spans end with their part of the table, and cannot blow it up', async () => {
    const out = await text(
      '<table><thead><tr><th rowspan="9">A</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>',
    );
    expect(out).toContain('\nA\nb\n');
    const wide = '<tr><td colspan="1000" rowspan="1000">x</td></tr>'.repeat(3000);
    expect((await text(`<table>${wide}</table>`)).length).toBeLessThan(5_000_000);
  });
  test('a list that starts an item has lines of its own', async () => {
    const out = await text('<list><item><list><item>a</item><item>b</item></list></item></list>');
    expect(out).toContain('\n  -\n    - a\n    - b\n');
  });
});

test('--check of a document that names no R2.1 template itself is not a pass', async () => {
  const old = { 'old.xml': sample('onc-nt-missing-patientname-r11-v2') };
  const { code, out } = await command(['--check', 'old.xml'], old);
  expect(code).toBe(2);
  expect(out).toContain('The document itself names no C-CDA R2.1 template');
});

test('a failure while writing is told with code 2, not as a finding', async () => {
  let told = '';
  const code = await run(['--json', 'x'], {
    version: '1',
    read: () => Promise.resolve(new TextEncoder().encode(record(''))),
    page: () => '',
    out: () => {
      throw new RangeError('Invalid string length');
    },
    err: (text) => {
      told += text;
    },
  });
  expect([code, told]).toEqual([2, 'The output cannot be written: Invalid string length\n']);
});
