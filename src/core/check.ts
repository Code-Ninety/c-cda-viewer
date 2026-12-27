// The basic check: rules of HL7's Schematron for C-CDA R2.1, carried as data in rules.json.
import data from './rules.json' with { type: 'json' };
import type { CheckReport, ClinicalDocument, Finding, XmlElement } from './types.ts';
import { children, clean, elementsOf, HL7, SDTC } from './values.ts';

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
type Naming = Extract<Rule, { kind: 'template' }>;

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
  (data.templates as RuleSet[]).map((one) => [
    keyOf(one.of, one.template, one.extension || undefined),
    one,
  ]),
);

function keyOf(of: string, root?: string, extension?: string): string {
  return JSON.stringify([of, root, extension]);
}

// --- paths ---------------------------------------------------------------------------------------

/** How often the element names this template. An extension must match exactly. */
function templateCount(element: XmlElement, root: string, extension?: string): number {
  return children(element, 'templateId').filter(
    ({ attributes }) =>
      attributes.get('root') === root && attributes.get('extension') === (extension || undefined),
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
  return step.template === undefined || templateCount(element, step.template, step.extension) > 0;
}

function follow(from: XmlElement, path: readonly Step[]): XmlElement[] {
  return path.reduce(
    (found, step) =>
      found.flatMap((element) => elementsOf(element).filter((one) => fits(one, step))),
    [from],
  );
}

// --- words ---------------------------------------------------------------------------------------

/** The path as a reader knows it: the wrappers called component are left out. */
function written(path: readonly Step[]): string {
  // Stryker disable next-line ConditionalExpression: today only the ends of paths are more than a name.
  const names = path.map((step) => (typeof step === 'string' ? step : step.name));
  const shorter = names.filter((name) => name !== 'component');
  return (shorter.length > 0 ? shorter : names).join('/');
}

function templateText(root: string, extension?: string): string {
  return extension ? `${root}, ${extension}` : root;
}

function described(step: Step): { name: string; details: string } {
  if (typeof step === 'string') return { name: step, details: '' };
  if (step.template !== undefined) {
    const name = NAMES.get(step.template) ?? `${step.name} of template`;
    return { name: `${name} (${templateText(step.template, step.extension)})`, details: '' };
  }
  const attributes = Object.entries(step.attributes ?? {}).map(([name, value]) =>
    value === null ? `a ${name}` : `${name}="${value}"`,
  );
  return { name: step.name, details: ` with ${attributes.join(' and ')}` };
}

/** What has to be there: the thing the rule holds, else the end of its path. */
function wanted(rule: Counting): { name: string; details: string } {
  const path = rule.holding ?? rule.count;
  const found = described(path.at(-1) as Step);
  if (path.length === 1) return found;
  return { ...found, name: `${written(path.slice(0, -1))}/${found.name}` };
}

function article(name: string): string {
  return VOWEL.test(name) ? 'an' : 'a';
}

function but(count: number): string {
  return `but has ${count === 0 ? 'none' : count}`;
}

// --- rules ---------------------------------------------------------------------------------------

function counted(from: XmlElement, rule: Counting): number {
  const found = follow(from, rule.count);
  const { holding } = rule;
  if (holding === undefined) return found.length;
  return found.filter((one) => follow(one, holding).length === 1).length;
}

function templateProblem(element: XmlElement, rule: Naming): string | null {
  const count = templateCount(element, rule.template, rule.extension);
  if (count === 1) return null;
  const template = templateText(rule.template, rule.extension);
  return `${element.name} must name the template ${template} exactly once, but names it ${count} times.`;
}

function comparisonProblem(element: XmlElement, rule: Comparing): string | null {
  const one = follow(element, rule.count).length;
  const other = follow(element, rule.other).length;
  if (rule.is === 'same' ? one === other : one <= other) return null;
  const relation = rule.is === 'same' ? 'as many' : 'at least as many';
  return `There must be ${relation} ${written(rule.other)} as ${written(rule.count)}, but there are ${other} and ${one}.`;
}

/** A nullFlavor and no entry, or an entry that holds what the rule names. */
function entriesProblem(element: XmlElement, rule: Counting): string | null {
  if (element.attributes.has('nullFlavor')) {
    const { length } = children(element, 'entry');
    if (length === 0) return null;
    return `${element.name} has a nullFlavor, so it must have no entry, but has ${length}.`;
  }
  if (counted(element, rule) > 0) return null;
  const { name } = wanted(rule);
  return `${element.name} must have at least one entry with ${article(name)} ${name}, or a nullFlavor and no entry.`;
}

/** One fitting place is enough: HL7's Schematron is that lenient. */
function countProblem(element: XmlElement, rule: Counting): string | null {
  if (rule.if !== undefined && follow(element, rule.if).length === 0) return null;
  const places = rule.in === undefined ? [element] : follow(element, rule.in);
  const counts = places.map((place) => counted(place, rule));
  if (counts.some((count) => (rule.is === 'one' ? count === 1 : count > 0))) return null;
  const where = rule.in === undefined ? element.name : written(rule.in);
  const { name, details } = wanted(rule);
  if (rule.is === 'one') {
    return `${where} must have exactly one ${name}${details}, ${but(counts[0] ?? 0)}.`;
  }
  if (details !== '') return `${where} must have ${article(name)} ${name}${details}.`;
  return `${where} must have at least one ${name}, but has none.`;
}

/** What is wrong, in one sentence. Null when the rule holds. */
function problem(element: XmlElement, rule: Rule): string | null {
  if (rule.kind === 'template') return templateProblem(element, rule);
  if (rule.kind === 'compare') return comparisonProblem(element, rule);
  return rule.kind === 'entries' ? entriesProblem(element, rule) : countProblem(element, rule);
}

// --- the walk ------------------------------------------------------------------------------------

/** /ClinicalDocument/component/structuredBody/component[3]/section, counting from 1. */
function step(element: XmlElement, position: number, many: boolean): string {
  return many ? `/${element.name}[${position}]` : `/${element.name}`;
}

/** Every element with its path, in the order of the file. */
function* elements(root: XmlElement): Generator<[XmlElement, () => string]> {
  const open: [XmlElement, () => string][] = [[root, () => step(root, 1, false)]];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    yield next;
    const [element, path] = next;
    const total = new Map<string, number>();
    const inner = elementsOf(element).map((one) => {
      const name = `{${one.namespace}}${one.name}`;
      const position = (total.get(name) ?? 0) + 1;
      total.set(name, position);
      return { one, name, position };
    });
    for (const { one, name, position } of inner.reverse()) {
      const many = total.get(name) !== 1;
      open.push([one, () => `${path()}${step(one, position, many)}`]);
    }
  }
}

/** The sets of rules an element asks for by its templateIds, each once. */
function setsOf(element: XmlElement): RuleSet[] {
  if (element.namespace !== HL7) return [];
  const found = children(element, 'templateId').flatMap(
    ({ attributes }) =>
      TEMPLATES.get(keyOf(element.name, attributes.get('root'), attributes.get('extension'))) ?? [],
  );
  return [...new Set(found)];
}

function checkElement(element: XmlElement, path: string, sets: RuleSet[]): Finding[] {
  const { line, column } = element;
  const rules = new Set(sets.flatMap((set) => set.rules));
  return [...rules].flatMap((rule) => {
    const found = problem(element, RULES.get(rule) as Rule);
    return found === null ? [] : [{ rule, path, message: clean(found), line, column }];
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
    // Stryker disable next-line ConditionalExpression: this only saves time.
    if (sets.length === 0) continue;
    const path = pathOf();
    for (const { template, extension, name } of sets) {
      report.checked.push({ root: template, extension, name, path });
    }
    for (const finding of checkElement(element, path, sets)) report.findings.push(finding);
  }
  return report;
}
