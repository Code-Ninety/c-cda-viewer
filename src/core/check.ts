// The basic check: rules of HL7's Schematron for C-CDA R2.1, carried as data in rules.json.
import data from './rules.json' with { type: 'json' };
import type { CheckReport, ClinicalDocument, Finding, XmlElement } from './types.ts';
import { clean, elementsOf, HL7, SDTC } from './values.ts';

interface Selector {
  name: string;
  sdtc?: boolean;
  /** A value of null: any value. */
  attributes?: Record<string, string | null>;
  template?: string;
  /** Empty: the templateId carries none. */
  extension?: string;
}
type Step = string | Selector;

type Rule =
  | { kind: 'template'; template: string; extension: string }
  | { kind: 'compare'; count: Step[]; is: 'same' | 'atMost'; other: Step[] }
  | {
      kind: 'count' | 'entries';
      is: 'one' | 'some';
      count: Step[];
      in?: Step[];
      if?: Step[];
      holding?: Step[];
    };

type Counting = Extract<Rule, { kind: 'count' | 'entries' }>;
type Comparing = Extract<Rule, { kind: 'compare' }>;

interface RuleSet {
  of: string;
  template: string;
  extension: string;
  name: string;
  rules: string[];
}

const VOWEL = /^[AEIOUaeiou]/u;
const RULES = new Map(Object.entries(data.rules) as [string, Rule][]);
const NAMES = new Map(Object.entries(data.names));
const TEMPLATES = new Map(
  (data.templates as RuleSet[]).map((one) => [keyOf(one.of, one.template, one.extension), one]),
);

function keyOf(of: string, root: string, extension: string): string {
  return `${of} ${root} ${extension}`;
}

// --- paths ---------------------------------------------------------------------------------------

/** How often the element names this template. An extension must match exactly. */
function templateCount(element: XmlElement, root: string, extension: string): number {
  return elementsOf(element).filter(
    (one) =>
      one.name === 'templateId' &&
      one.namespace === HL7 &&
      one.attributes.get('root') === root &&
      one.attributes.get('extension') === (extension === '' ? undefined : extension),
  ).length;
}

function fits(element: XmlElement, step: Step): boolean {
  if (typeof step === 'string') return element.name === step && element.namespace === HL7;
  if (element.name !== step.name || element.namespace !== (step.sdtc ? SDTC : HL7)) return false;
  const attributes = Object.entries(step.attributes ?? {}).every(([name, value]) => {
    const found = element.attributes.get(name);
    return value === null ? found !== undefined : found === value;
  });
  if (!attributes) return false;
  return (
    step.template === undefined || templateCount(element, step.template, step.extension ?? '') > 0
  );
}

function follow(from: XmlElement, path: readonly Step[]): XmlElement[] {
  return path.reduce(
    (found, step) =>
      found.flatMap((element) => elementsOf(element).filter((one) => fits(one, step))),
    [from],
  );
}

// --- rules ---------------------------------------------------------------------------------------

function counted(from: XmlElement, rule: Counting): number {
  const found = follow(from, rule.count);
  const { holding } = rule;
  if (holding === undefined || rule.kind === 'entries') return found.length;
  return found.filter((one) => follow(one, holding).length === 1).length;
}

function enough(rule: Counting, count: number): boolean {
  return rule.is === 'one' ? count === 1 : count > 0;
}

/** Entries of which at least one holds what the rule names. */
function entriesCount(element: XmlElement, rule: Counting): number {
  const found = follow(element, rule.count);
  const { holding } = rule;
  if (holding === undefined) return found.length;
  return found.filter((one) => follow(one, holding).length > 0).length;
}

function brokenComparison(element: XmlElement, rule: Comparing): number[] | null {
  const one = follow(element, rule.count).length;
  const other = follow(element, rule.other).length;
  const holds = rule.is === 'same' ? one === other : one <= other;
  return holds ? null : [one, other];
}

/** A nullFlavor and no entry, or the count holds. */
function brokenEntries(element: XmlElement, rule: Counting): number[] | null {
  if (element.attributes.has('nullFlavor')) {
    const entries = follow(element, ['entry']).length;
    return entries === 0 ? null : [entries];
  }
  const count = entriesCount(element, rule);
  return enough(rule, count) ? null : [count];
}

function brokenCount(element: XmlElement, rule: Counting): number[] | null {
  if (rule.if !== undefined && follow(element, rule.if).length === 0) return null;
  const places = rule.in === undefined ? [element] : follow(element, rule.in);
  const counts = places.map((place) => counted(place, rule));
  return counts.some((count) => enough(rule, count)) ? null : [counts[0] ?? 0];
}

/** What the rule found, when it is broken: the numbers for the message. Null when it holds. */
function broken(element: XmlElement, rule: Rule): number[] | null {
  if (rule.kind === 'template') {
    const count = templateCount(element, rule.template, rule.extension);
    return count === 1 ? null : [count];
  }
  if (rule.kind === 'compare') return brokenComparison(element, rule);
  return rule.kind === 'entries' ? brokenEntries(element, rule) : brokenCount(element, rule);
}

// --- messages ------------------------------------------------------------------------------------

function nameOf(step: Step): string {
  return typeof step === 'string' ? step : step.name;
}

/** The path as a reader knows it: the wrappers called component are left out. */
function written(path: readonly Step[]): string {
  const names = path.map(nameOf);
  const shorter = names.filter((name) => name !== 'component');
  return (shorter.length > 0 ? shorter : names).join('/');
}

function templateText(root: string, extension: string): string {
  return extension === '' ? root : `${root}, ${extension}`;
}

function described(step: Step): { name: string; details: string } {
  if (typeof step === 'string') return { name: step, details: '' };
  if (step.template !== undefined) {
    const known = NAMES.get(step.template);
    const template = templateText(step.template, step.extension ?? '');
    const name = known ?? `${step.name} of template`;
    return { name: `${name} (${template})`, details: '' };
  }
  const attributes = Object.entries(step.attributes ?? {}).map(([name, value]) =>
    value === null ? `a ${name}` : `${name}="${value}"`,
  );
  const details = attributes.length === 0 ? '' : ` with ${attributes.join(' and ')}`;
  return { name: step.name, details };
}

/** What has to be there: the thing the rule holds, else the end of its path. */
function wanted(rule: Counting): { name: string; details: string } {
  const path = rule.holding ?? rule.count;
  const last = path.at(-1) ?? 'element';
  const found = described(last);
  if (path.length === 1) return found;
  return { ...found, name: `${written(path.slice(0, -1))}/${found.name}` };
}

function countMessage(subject: string, rule: Counting, count: number): string {
  const where = rule.in === undefined ? subject : written(rule.in);
  const { name, details } = wanted(rule);
  const article = VOWEL.test(name) ? 'an' : 'a';
  if (rule.kind === 'entries') {
    return `${where} must have at least one entry with ${article} ${name}, or a nullFlavor and no entry.`;
  }
  const but = count === 0 ? 'none' : String(count);
  if (rule.is === 'one') {
    return `${where} must have exactly one ${name}${details}, but has ${but}.`;
  }
  if (details !== '') return `${where} must have ${article} ${name}${details}.`;
  return `${where} must have at least one ${name}, but has ${but}.`;
}

function message(subject: string, rule: Rule, counts: number[]): string {
  const [count = 0, other = 0] = counts;
  if (rule.kind === 'template') {
    const template = templateText(rule.template, rule.extension);
    return `${subject} must name the template ${template} exactly once, but names it ${count} times.`;
  }
  if (rule.kind === 'compare') {
    const first = written(rule.count);
    const second = written(rule.other);
    const relation = rule.is === 'same' ? 'as many' : 'at least as many';
    return `There must be ${relation} ${second} as ${first}, but there are ${other} and ${count}.`;
  }
  return countMessage(subject, rule, count);
}

// --- the walk ------------------------------------------------------------------------------------

/** /ClinicalDocument/component/structuredBody/component[3]/section, counting from 1. */
function step(element: XmlElement, position: number, many: boolean): string {
  return many ? `/${element.name}[${position}]` : `/${element.name}`;
}

/** Every element with its path. Only documents and sections are looked at further. */
function* elements(root: XmlElement): Generator<[XmlElement, () => string]> {
  const open: [XmlElement, () => string][] = [[root, () => step(root, 1, false)]];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    yield next;
    const [element, path] = next;
    const inner = elementsOf(element);
    if (inner.length === 0) continue;
    const total = new Map<string, number>();
    const positions = inner.map((one) => {
      const name = `{${one.namespace}}${one.name}`;
      const position = (total.get(name) ?? 0) + 1;
      total.set(name, position);
      return [name, position] as const;
    });
    for (let at = inner.length - 1; at >= 0; at -= 1) {
      const one = inner[at];
      const [name, position] = positions[at] ?? ['', 1];
      if (one === undefined) continue;
      const many = (total.get(name) ?? 0) > 1;
      open.push([one, () => `${path()}${step(one, position, many)}`]);
    }
  }
}

/** The sets of rules an element asks for by its templateIds, each once. */
function setsOf(element: XmlElement): RuleSet[] {
  if (element.namespace !== HL7) return [];
  if (element.name !== 'section' && element.name !== 'ClinicalDocument') return [];
  const found = new Set<RuleSet>();
  for (const one of elementsOf(element)) {
    if (one.name !== 'templateId' || one.namespace !== HL7) continue;
    const extension = one.attributes.get('extension');
    if (extension === '') continue;
    const set = TEMPLATES.get(
      keyOf(element.name, one.attributes.get('root') ?? '', extension ?? ''),
    );
    if (set !== undefined) found.add(set);
  }
  return [...found];
}

function checkElement(element: XmlElement, path: string, sets: RuleSet[]): Finding[] {
  const ids = new Set(sets.flatMap((set) => set.rules));
  return [...ids].flatMap((id) => {
    const rule = RULES.get(id);
    const counts = rule === undefined ? null : broken(element, rule);
    if (rule === undefined || counts === null) return [];
    const text = clean(message(element.name, rule, counts));
    const { line, column } = element;
    return [{ rule: id, path, message: text, line, column }];
  });
}

export const ONLY_SECTIONS =
  'The document itself names no C-CDA R2.1 template, so only sections of it were checked.';

/** False when only sections were checked: the document is then of a release without rules here. */
export function wholeChecked({ checked }: CheckReport): boolean {
  return checked.some(({ path }) => path === '/ClinicalDocument');
}

export function checkDocument(document: ClinicalDocument): CheckReport {
  const report: CheckReport = { checked: [], findings: [] };
  for (const [element, pathOf] of elements(document.root)) {
    const sets = setsOf(element);
    if (sets.length === 0) continue;
    const path = pathOf();
    for (const { template, extension, name } of sets) {
      report.checked.push({ root: template, extension, name, path });
    }
    for (const finding of checkElement(element, path, sets)) report.findings.push(finding);
  }
  report.findings.sort((a, b) => a.line - b.line || a.column - b.column);
  return report;
}
