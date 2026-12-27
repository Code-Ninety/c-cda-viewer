import { checkDocument, ONLY_SECTIONS, wholeChecked } from './core/check.ts';
import { readDocument } from './core/document.ts';
import { toText } from './core/text.ts';
import type { CheckReport, ClinicalDocument } from './core/types.ts';
import { clean } from './core/values.ts';
import { ReadError } from './core/xml.ts';

/** What the command needs from the world, so that tests can stand in for it. */
export interface Around {
  version: string;
  read: (path: string) => Promise<Uint8Array>;
  /** The page for the browser: one HTML file that needs no other. */
  page: () => string;
  out: (text: string) => void;
  err: (text: string) => void;
}

export const HELP = `Usage: c-cda-viewer [--check] [--json] <file>...
       c-cda-viewer --page > viewer.html

Shows C-CDA health records as plain text. "-" reads standard input.
Everything stays on this computer: nothing is sent and nothing is stored.

  --check    check against HL7's rules for documents and sections of C-CDA R2.1
  --json     write the records, or the checks, as a JSON list
  --page     write the viewer for the browser, one HTML file
  --help     show this text
  --version  show the version

Exit codes: 0 read, or nothing found; 1 --check found something; 2 a file
could not be read, or --check had no rules for the document itself.

Not medical advice, not a certification.
`;

const OPTIONS = new Set(['--check', '--json']);
const STEERING_IN_JSON = /(?!\n)[\p{Cc}\p{Bidi_Control}]/gu;

interface Outcome {
  code: number;
  /** What goes into the JSON list. */
  entry?: object;
  /** What is printed when JSON is not asked for. */
  text?: string;
}

/** JSON with the characters that can steer a terminal written as escapes. */
function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`.replace(
    STEERING_IN_JSON,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function checkText(path: string, { checked, findings }: CheckReport): string {
  const lines = findings.map(
    (one) => `${path}:${one.line}:${one.column}: ${one.message} [${one.rule}]`,
  );
  const found = findings.length === 0 ? 'nothing found' : plural(findings.length, 'finding');
  const only = wholeChecked({ checked, findings }) ? '' : ` ${ONLY_SECTIONS}`;
  const summary = `${path}: ${found} in ${plural(checked.length, 'template')}.${only}`;
  return clean(`${[...lines, summary].join('\n')} This is a basic check, not a certification.\n`);
}

function checked(path: string, document: ClinicalDocument, around: Around): Outcome {
  const report = checkDocument(document);
  const entry = { path, ...report };
  if (report.checked.length === 0) {
    const message = 'names no C-CDA R2.1 template with rules here, so nothing was checked.';
    around.err(clean(`${path}: ${message}\n`));
    return { code: 2, entry };
  }
  const passed = wholeChecked(report) ? 0 : 2;
  return { code: report.findings.length > 0 ? 1 : passed, entry, text: checkText(path, report) };
}

function shown(path: string, document: ClinicalDocument): Outcome {
  const { root: _, ...rest } = document;
  return { code: 0, entry: { path, document: rest }, text: toText(document) };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function problem(path: string, error: unknown): string {
  if (error instanceof ReadError) {
    return `${path}:${error.line}:${error.column}: ${error.message}`;
  }
  return `${path}: ${reason(error)}`;
}

async function one(path: string, check: boolean, around: Around): Promise<Outcome> {
  try {
    const document = readDocument(await around.read(path));
    return check ? checked(path, document, around) : shown(path, document);
  } catch (error) {
    around.err(`${clean(problem(path, error))}\n`);
    return { code: 2 };
  }
}

export async function run(args: readonly string[], around: Around): Promise<number> {
  if (args.includes('--help')) {
    around.out(HELP);
    return 0;
  }
  if (args.includes('--version')) {
    around.out(`${around.version}\n`);
    return 0;
  }
  if (args.includes('--page')) {
    if (args.length > 1) {
      around.err(`--page stands alone.\n\n${HELP}`);
      return 2;
    }
    around.out(around.page());
    return 0;
  }
  const options = args.filter((arg) => arg.startsWith('-') && arg !== '-');
  const unknown = options.find((option) => !OPTIONS.has(option));
  const paths = args.filter((arg) => !options.includes(arg));
  if (unknown !== undefined || paths.length === 0) {
    const named = unknown === undefined ? '' : clean(`Unknown option ${unknown}.\n\n`);
    around.err(`${named}${HELP}`);
    return 2;
  }
  try {
    return await write(paths, options, around);
  } catch (error) {
    around.err(`${clean(`The output cannot be written: ${reason(error)}`)}\n`);
    return 2;
  }
}

async function write(paths: string[], options: string[], around: Around): Promise<number> {
  const asJson = options.includes('--json');
  const entries: object[] = [];
  let worst = 0;
  for (const path of paths) {
    const { code, entry, text } = await one(path, options.includes('--check'), around);
    worst = Math.max(worst, code);
    if (entry !== undefined) entries.push(entry);
    if (!asJson && text !== undefined) around.out(text);
  }
  if (asJson) around.out(json(entries));
  return worst;
}
