# Specification

**Who uses it.** People who hold a C-CDA file (a patient's own export, a referral, a test file) and want to read it without sending it anywhere; developers and testers who write C-CDA and want to see what a reader sees and which basic rules are broken.

**What it is.** One page in the browser, one command, one library with the same core. No server, no request, no runtime dependency, nothing stored.

## Behavior
1. **Read.** Bytes or a string become a tree, by our own XML reader: XML 1.0 (fifth edition) with namespaces, UTF-8, UTF-16 with a mark, ISO-8859-1, windows-1252, US-ASCII. The root must be `ClinicalDocument` in `urn:hl7-org:v3`.
2. **Show.** Title, date, patient, author, custodian; then every section in the order of the file, sections inside sections too: paragraphs, lists, tables, captions, footnotes, line breaks, bold, italics, underline, sub, sup, deleted text marked. The words of a section are those that HL7's own stylesheet shows.
3. **Mark.** A notice stands where something is missing or cannot be shown. Kinds: `missing`, `noInformation` (the file gives a nullFlavor), `onlyCoded` (entries no text describes), `brokenReference`, `notShown` (picture, attached file, link address, foreign element, text outside cells or items), `unreadable`. Nothing is dropped in silence: children of the header, the patient, a body, a component or a section that the view leaves out (participants, guardian, a section's author) are named in one `notShown` notice. What stands inside the shown author and custodian, such as their address, is not named.
4. **Check.** 747 of the 797 error rules that HL7's Schematron for C-CDA R2.1 sets for whole documents and sections (`src/core/rules.json`; the 50 others stand there under `notCovered`). Same rule numbers, same places, same answer as the Schematron, also where that is lenient: a rule on `a/b` holds when one `a/b` fulfils it. A template counts only with its exact extension.

Exact wording of every notice and finding: `test/document.test.ts`, `test/narrative.test.ts`, `test/check.test.ts`, `test/official-synthetic.test.ts`; of the text: `test/text.test.ts`. Dates keep their own time zone and precision and are never converted. Display text of a code: displayName, originalText, translation, code.

## Public interface (`src/index.ts`; types in `src/core/types.ts`)
```ts
readDocument(input: string | Uint8Array, limits?: Partial<Limits>): ClinicalDocument  // throws ReadError
checkDocument(document: ClinicalDocument): CheckReport                      // never throws
toText(document: ClinicalDocument): string
class ReadError extends Error { code: ReadProblem; line: number; column: number }
const LIMITS: Limits                                                         // frozen; what you leave out of limits stays
```
**Command:** `c-cda-viewer [--check] [--json] <file>...`, `-` for standard input. `c-cda-viewer --page` writes the page to standard output. Codes: 0 read, or nothing found; 1 `--check` found something; 2 a file could not be read, the output could not be written, or `--check` had no rules for the document itself (then only its sections were checked, or nothing). One bad file does not stop the others. `file:line:column: message [rule]`.

**Page:** file picker, dropping a file, one official example, "Close the record". A list of the sections, the record, the notices in their places, the check in its own part. Prints well. Works by keyboard, with a screen reader and on a phone 360 pixels wide. Names the tests look for: `scripts/check-page.ts`.

## Limits against hostile input
| Danger | Answer |
|---|---|
| DOCTYPE, entities, external files | Any DOCTYPE is refused. Only the five named entities and numbered characters are read |
| Size, depth, number | `LIMITS`: 50 MB, 200 levels, 1 million elements, 1,000 attributes on one element; refused before the work is done |
| Tables that crash a browser | On the page, cells stop spanning beyond 1,000,000 places in a record, and a row is cut after 5,000 cells; as text, the first 20 columns are kept in line |
| Slow input | Time grows evenly with length: no rescans, no regular expression that goes back, no string built piece by piece |
| Script, addresses, styles from the file | The core gives words and numbers, no markup. The page writes with `textContent` and creates only elements it names itself. No `href`, `src`, `style`, `class`, `id` or event from the file |
| Requests | Policy: `default-src 'none'`, script and style by hash, Trusted Types. Pictures, links and attached files are named, never opened |
| Terminal codes | Control and direction characters become U+FFFD in `toText` and in every message; a message is always one line |
| Names such as `__proto__` | `Map` and `Set`, never a plain object, for anything from the file |
| Error messages | Never repeat the file |

## What it does not do
Not medical advice, not a certification. It does not check coded entries, value sets or code lists, nor the XML schema, nor releases other than R2.1: such a record is shown, and the check says that nothing was checked. It does not compare the coded entries with the text. It does not open attached PDFs or pictures, change files, convert to FHIR, or run as an MCP server: a health record should not pass through a model by default.
