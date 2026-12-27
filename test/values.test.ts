import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  addressText,
  nameText,
  notice,
  nullFlavorText,
  quoted,
  readCode,
  telecomText,
  timeText,
} from '../src/core/values.ts';
import { readXml } from '../src/core/xml.ts';

const one = (inside: string) => readXml(`<x xmlns="urn:hl7-org:v3">${inside}</x>`);

describe('timeText', () => {
  test.each([
    ['1975', '1975'],
    ['197505', 'May 1975'],
    ['19750501', 'May 1, 1975'],
    ['2013092105', 'September 21, 2013, 05h'],
    ['201309210500', 'September 21, 2013, 05:00'],
    ['201309210500-0800', 'September 21, 2013, 05:00 (UTC-08:00)'],
    ['20130921050059+0530', 'September 21, 2013, 05:00:59 (UTC+05:30)'],
    ['20130921050059.123+0000', 'September 21, 2013, 05:00:59 (UTC+00:00)'],
    ['20130921-0500', 'September 21, 2013 (UTC-05:00)'],
    ['20240229', 'February 29, 2024'],
  ])('%s', (value, text) => {
    expect(timeText(value)).toBe(text);
  });
  test.each([
    '',
    '197',
    '19751',
    '19751301',
    '20230229',
    '19750532',
    '201309212500',
    '201309210560',
    '2013-09-21',
    '1975x',
    ' 1975',
    '201309210500-2500',
    '20130921.5',
  ])('cannot be read: "%s"', (value) => {
    expect(timeText(value)).toBeNull();
  });
  test('every real day is read, whatever the time zone of the computer', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('1850-01-01'), max: new Date('2150-01-01'), noInvalidDate: true }),
        (day) => {
          const value = day.toISOString().slice(0, 10).replaceAll('-', '');
          const text = day.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
          expect(timeText(value)).toBe(text);
        },
      ),
    );
  });
});

test('nullFlavorText gives the reason in words and keeps the code', () => {
  expect(nullFlavorText('NI')).toBe('no information (NI)');
  expect(nullFlavorText('NASK')).toBe('not asked (NASK)');
  expect(nullFlavorText('ASKU')).toBe('asked but not known (ASKU)');
  expect(nullFlavorText('UNK')).toBe('unknown (UNK)');
  expect(nullFlavorText('MSK')).toBe('hidden for privacy or security (MSK)');
  expect(nullFlavorText('NA')).toBe('does not apply (NA)');
  expect(nullFlavorText('NAV')).toBe('not available at the moment (NAV)');
  expect(nullFlavorText('OTH')).toBe('other (OTH)');
  expect(nullFlavorText('constructor')).toBe('reason not known (constructor)');
});

test('nameText: the parts in their order, or the plain text', () => {
  expect(nameText(one('<given>Eve</given>\n<given>Q.</given><family> Everywoman </family>'))).toBe(
    'Eve Q. Everywoman',
  );
  expect(nameText(one('Eve\n  Everywoman'))).toBe('Eve Everywoman');
  expect(nameText(one('<given nullFlavor="UNK"/>'))).toBe('');
});

test('addressText: street, city, state and postal code, country', () => {
  const address = one(`<country>US</country><streetAddressLine>2222 Home Street</streetAddressLine>
    <streetAddressLine>Apt. 3</streetAddressLine><city>Beaverton</city><state>OR</state>
    <postalCode>97867</postalCode><useablePeriod><low value="2001"/></useablePeriod>`);
  expect(addressText(address)).toBe('2222 Home Street, Apt. 3, Beaverton, OR 97867, US');
  expect(addressText(one('<city>Beaverton</city>'))).toBe('Beaverton');
  expect(addressText(one('2222 Home Street\n Beaverton'))).toBe('2222 Home Street Beaverton');
});

test('telecomText: no scheme in front of phone numbers and mail addresses', () => {
  expect(telecomText('tel:+1(555)555-2003')).toBe('+1(555)555-2003');
  expect(telecomText('tel: +1(555)555-5000')).toBe('+1(555)555-5000');
  expect(telecomText('mailto:eve@example.com')).toBe('eve@example.com');
  expect(telecomText('fax:+1555')).toBe('+1555 (fax)');
  expect(telecomText('https://example.com')).toBe('https://example.com');
  expect(telecomText('javascript:alert(1)')).toBe('javascript:alert(1)');
});

describe('readCode', () => {
  const code = (attributes: string, inside = '') =>
    readCode(readXml(`<code xmlns="urn:hl7-org:v3" ${attributes}>${inside}</code>`));
  test('takes the name, then the original text, then a translation, then the code', () => {
    const translation = '<translation code="2" displayName="Translated"/>';
    const original = '<originalText> As\n written </originalText>';
    expect(code('code="F" codeSystem="1.2" displayName="Female"', original)).toEqual({
      code: 'F',
      system: '1.2',
      text: 'Female',
    });
    expect(code('code="F"', original + translation)?.text).toBe('As written');
    expect(code('code="F"', translation)).toEqual({ code: 'F', system: null, text: 'Translated' });
    expect(code('code="F"')?.text).toBe('F');
  });
  test('nothing to show is null', () => {
    expect(code('nullFlavor="UNK"')).toBeNull();
    expect(readCode(undefined)).toBeNull();
  });
});

describe('small things that would be wrong in silence', () => {
  test.each(['19750001', '19750500', '20230431', '20230631', '20230931', '20231131'])(
    'no such day: %s',
    (value) => expect(timeText(value)).toBeNull(),
  );
  test('children of another namespace are no part of HL7, but their words stay', () => {
    expect(readCode(one('<originalText xmlns="urn:other">a</originalText>'))).toBeNull();
    expect(addressText(one('<city xmlns="urn:other">Oslo</city><city>Bergen</city>'))).toBe(
      'Oslo, Bergen',
    );
  });
  test('text in pieces is one word', () => {
    expect(nameText(one('<given>An<x/>na</given>'))).toBe('Anna');
    expect(
      addressText(one('<state>N</state><postalCode>1</postalCode><postalCode>2</postalCode>')),
    ).toBe('N 1 2');
  });
  test('an address keeps elements it does not know', () => {
    expect(addressText(one('<county>Viken</county><country>NO</country>'))).toBe('Viken, NO');
  });
  test('only a scheme at the start is taken away', () => {
    expect(telecomText('http://x/tel:1')).toBe('http://x/tel:1');
  });
  test('the first translation with words', () => {
    const code =
      '<translation code="1"/><translation displayName=" Flu "/><translation displayName="B"/>';
    expect(readCode(one(code))?.text).toBe('Flu');
  });
  test('a value of 200 characters is whole, a longer one is cut', () => {
    expect(quoted('a'.repeat(200))).toBe(`"${'a'.repeat(200)}"`);
    expect(quoted('a'.repeat(201))).toBe(`"${'a'.repeat(200)}…"`);
  });
  test('a notice is one line with its place', () => {
    expect(notice('missing', 'a\nb\tc\u0007', { line: 3, column: 4 })).toEqual({
      kind: 'missing',
      message: 'a b c\uFFFD',
      line: 3,
      column: 4,
    });
  });
});
