// Dates, names, addresses, codes and the small steps through an HL7 tree.
import type { Code, Notice, NoticeKind, Place, XmlElement } from './types.ts';

export const HL7 = 'urn:hl7-org:v3';
export const SDTC = 'urn:hl7-org:sdtc';

export function elementsOf(parent: XmlElement): XmlElement[] {
  return parent.children.filter((child) => typeof child !== 'string');
}

export function children(parent: XmlElement, name: string, namespace = HL7): XmlElement[] {
  return elementsOf(parent).filter((one) => one.name === name && one.namespace === namespace);
}

export function child(parent: XmlElement | undefined, name: string): XmlElement | undefined {
  return parent && elementsOf(parent).find((one) => one.name === name && one.namespace === HL7);
}

/** Every element at the end of a path of names, in the order of the file. */
export function at(parent: XmlElement, ...path: string[]): XmlElement[] {
  return path.reduce((found, name) => found.flatMap((one) => children(one, name)), [parent]);
}

export function textContent(element: XmlElement): string {
  return element.children
    .map((one) => (typeof one === 'string' ? one : textContent(one)))
    .join('');
}

const BLANKS = /[ \t\r\n\u00a0]+/g;
const ENDS = /^ | $/g;

/** Runs of blanks become one space, none at the ends. */
export function fold(text: string): string {
  return text.replace(BLANKS, ' ').replace(ENDS, '');
}

/** Control and direction characters, which can steer a terminal or turn words around. */
const STEERING = /(?![\t\n])[\p{Cc}\p{Bidi_Control}]/gu;

/** Line ends and tabs stay. */
export function clean(text: string): string {
  return text.replace(STEERING, '\uFFFD');
}

const QUOTED = 200;

/** A value from the file, to stand inside a message. */
export function quoted(value: string): string {
  const short = value.length > QUOTED ? `${value.slice(0, QUOTED)}…` : value;
  return `"${short}"`;
}

export function notice(kind: NoticeKind, message: string, { line, column }: Place): Notice {
  return { kind, message: clean(message), line, column };
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const TIME =
  /^(\d{4})(?:(\d{2})(?:(\d{2})(?:(\d{2})(?:(\d{2})(?:(\d{2})(?:\.\d+)?)?)?)?)?)?(?:([+-])(\d{2})(\d{2}))?$/;

function daysIn(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function within(value: string | undefined, low: number, high: number): boolean {
  return value === undefined || (Number(value) >= low && Number(value) <= high);
}

function dateText(year: string, month?: string, day?: string): string | null {
  if (month === undefined) return year;
  if (!within(month, 1, 12)) return null;
  const name = MONTHS[Number(month) - 1];
  if (day === undefined) return `${name} ${year}`;
  if (!within(day, 1, daysIn(Number(year), Number(month)))) return null;
  return `${name} ${Number(day)}, ${year}`;
}

function clockText(hour?: string, minute?: string, second?: string): string | null {
  if (!(within(hour, 0, 23) && within(minute, 0, 59) && within(second, 0, 59))) return null;
  if (hour === undefined) return '';
  if (minute === undefined) return `, ${hour}h`;
  return second === undefined ? `, ${hour}:${minute}` : `, ${hour}:${minute}:${second}`;
}

/** A date as HL7 writes it, in words, in its own time zone and precision. */
export function timeText(value: string): string | null {
  const found = TIME.exec(value);
  if (found === null) return null;
  const [, year = '', month, day, hour, minute, second, sign, zoneHour, zoneMinute] = found;
  const date = dateText(year, month, day);
  const clock = clockText(hour, minute, second);
  if (date === null || clock === null) return null;
  if (!(within(zoneHour, 0, 23) && within(zoneMinute, 0, 59))) return null;
  const zone = sign === undefined ? '' : ` (UTC${sign}${zoneHour}:${zoneMinute})`;
  return `${date}${clock}${zone}`;
}

const REASONS = new Map([
  ['NI', 'no information'],
  ['NASK', 'not asked'],
  ['ASKU', 'asked but not known'],
  ['UNK', 'unknown'],
  ['MSK', 'hidden for privacy or security'],
  ['NA', 'does not apply'],
  ['NAV', 'not available at the moment'],
  ['OTH', 'other'],
]);

export function nullFlavorText(code: string): string {
  return `${REASONS.get(code) ?? 'reason not known'} (${code})`;
}

/** The parts of a name, or its plain text, in the order of the file. */
export function nameText(element: XmlElement): string {
  return element.children
    .map((one) => fold(typeof one === 'string' ? one : textContent(one)))
    .filter((part) => part !== '')
    .join(' ');
}

const ADDRESS_ENDS = ['city', 'state', 'postalCode', 'country', 'useablePeriod'];

export function addressText(element: XmlElement): string {
  const street = element.children.flatMap((one) => {
    if (typeof one === 'string') return [fold(one)];
    return ADDRESS_ENDS.includes(one.name) ? [] : [fold(textContent(one))];
  });
  const part = (name: string) =>
    children(element, name)
      .map((one) => fold(textContent(one)))
      .join(' ');
  const region = fold(`${part('state')} ${part('postalCode')}`);
  return [...street, part('city'), region, part('country')]
    .filter((one) => one !== '')
    .join(', ');
}

const SCHEME = /^(tel|mailto|fax):\s*/;

export function telecomText(value: string): string {
  const found = SCHEME.exec(value);
  if (found === null) return value;
  const rest = value.slice(found[0].length);
  return found[1] === 'fax' ? `${rest} (fax)` : rest;
}

function displayed(element: XmlElement): string | null {
  const written = child(element, 'originalText');
  const original = written === undefined ? '' : fold(textContent(written));
  const translated = children(element, 'translation')
    .map((one) => one.attributes.get('displayName'))
    .find((name) => name);
  const code = element.attributes.get('code');
  return element.attributes.get('displayName') || original || translated || code || null;
}

export function readCode(element: XmlElement | undefined): Code | null {
  if (element === undefined) return null;
  const text = displayed(element);
  if (text === null) return null;
  return {
    code: element.attributes.get('code') ?? null,
    system: element.attributes.get('codeSystem') ?? null,
    text,
  };
}
