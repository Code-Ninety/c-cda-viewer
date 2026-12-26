// Official samples: what we show of every section must be what HL7's own stylesheet shows.
import { describe, expect, test } from 'vitest';
import { readDocument } from '../src/core/document.ts';
import { ReadError, readXml } from '../src/core/xml.ts';
import { count, elements, flat, key, pieces, sample, sha256, textOf } from './support.ts';

/** HL7's own sample holds these words in a row, but outside its cells: told in a notice instead. */
const TOLD = new Map([
  ['social-history-sexual-orientation-gender-identity-sexual-orientation-g-9a76', '2001 -'],
]);

const good = key.samples.filter(({ clinicalDocument }) => clinicalDocument);

describe('official samples', () => {
  test('are the files the key was made from', () => {
    const changed = key.samples.filter((one) => sha256(sample(one.name)) !== one.sha256);
    expect(changed.map(({ name }) => name)).toEqual([]);
  });

  test.each(key.samples.filter(({ wellFormed }) => wellFormed))(
    'tree of $name',
    ({ name, tree }) => {
      const root = readXml(sample(name));
      const all = elements(root);
      expect({
        elements: all.length,
        attributes: all.reduce((sum, { attributes }) => sum + attributes.size, 0),
        text: sha256(textOf(root)),
        names: sha256(
          all.map((e) => (e.namespace === '' ? e.name : `{${e.namespace}}${e.name}`)).join('\n'),
        ),
      }).toEqual(tree);
    },
  );

  test.each(key.samples.filter(({ clinicalDocument }) => !clinicalDocument))(
    'refused: $name',
    ({ name, wellFormed }) => {
      let code = 'read';
      try {
        readDocument(sample(name));
      } catch (error) {
        if (!(error instanceof ReadError)) throw error;
        code = error.code;
      }
      if (wellFormed) expect(code).toBe('notClinicalDocument');
      else expect(['syntax', 'namespace', 'entity']).toContain(code);
    },
  );

  test.each(good)('sections of $name', ({ name, sections = [] }) => {
    const shown = flat(readDocument(sample(name)).sections);
    expect(shown.map(({ title }) => title)).toEqual(sections.map(({ title }) => title));
    for (const [at, { text, title: _, ...counts }] of sections.entries()) {
      const content = shown[at]?.content ?? [];
      const told = TOLD.get(name);
      const last = told === undefined ? -1 : (text?.lastIndexOf(told) ?? -1);
      if (text !== null) expect(pieces(content)).toEqual(text.filter((_, n) => n !== last));
      if (told !== undefined) expect(shown[at]?.notices[0]?.message).toContain(`"${told}"`);
      expect(count(content)).toEqual(counts);
    }
  });
});
