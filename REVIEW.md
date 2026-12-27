# Review, 27 December 2026

Read cold by someone who did not build it. Each fault was first a failing test, or a command where it says so, then fixed. No official answer was changed.

## Wrong or missing answers, fixed
| Finding | How it showed | Now |
|---|---|---|
| **The check passed what HL7's Schematron fails:** an entry with two of the required observations counted as good, in the 11 rules of kind `entries` | `key/synthetic.py` (new) builds records from the rules and asks the Schematron: 4 of 457 differed. The samples broke only 273 of 747 rules, so nothing had seen it | 0 of 794 stored records differ, nor did 7,360 more made with other seeds. Every one of the 747 rules is broken and held at least once |
| **A record of release 1.1 was "nothing found", exit 0,** because one of its sections happens to name an R2.1 template | `--check` on the official sample without a patient name | It says that the document itself was not checked, exit 2; the page says so too |
| **Left out in silence:** a second body, a second text of a section, and everything in the header but title, date, patient, author and custodian (participants, guardian, authenticator, encounter) | 5 tests in `test/document.test.ts` | Second bodies and texts are read. What the view leaves out is named in one notice |
| A reason the file gives (nullFlavor) was told as "missing" for the title and text of a section, author, custodian and patient, and not at all for race and ethnic group | 3 tests, same file | The reason stands there |
| **As text, values slid under the wrong heading** below a cell with `rowspan` or beside one with `colspan` | "a value never slides under another heading" | "(as above)" and empty cells keep columns in line |
| An author's time that cannot be read got no notice; a `city` of another namespace vanished from an address; a list that starts an item shared its line | own tests | Fixed |

## Hostile files, fixed
| Finding | How it showed | Now |
|---|---|---|
| **0.8 MB crashed the browser tab:** 20,000 cells with `colspan` and `rowspan` 1000 | Chrome: "Target crashed" | Spans end at 1,000,000 places in a record; in the page test |
| A row of 300,000 cells froze the tab for more than a minute | Chrome | Rows are cut after 5,000 cells; 900,000 cells take 13 s |
| `styleCode="Bold Bold …"` made one style, and one element inside another, for each word | "a style named a million times is one style" | One |
| 1.9 million small elements, inside the limits, ended Node: out of memory | command | Limit 1 million, and elements without attributes share one map. All 29 hostile inputs of 5 to 50 MB are read or refused in under 10 s and 2 GB |
| `&#10;` in an attribute started a line of its own, so a file could write notices | "no value from the file starts a line of its own" | A notice is one line |
| JSON too long for a string: stack trace and exit 1, which means "found something" | 300,000 lines, 90 lists deep | One sentence, exit 2 |
| `readDocument(x, { size })` switched every other limit off without a word | "one limit can be changed, and the others stay" | Defaults stay; `LIMITS` is frozen |

Looked for and not found: entities or DOCTYPE read, a request, script or address from the file in the page, slow regular expressions, file content in an error.

## Tests that proved little, fixed
- The labels of the text ("Patient", "Born") could all be empty and every test passed. `test/text.test.ts` compares whole records word for word.
- Blanks, misplaced elements in tables and lists, windows-1252 and most sentences of the XML reader were not tested. They are now, one by one.
- Two tests of time failed now and then on a busy computer: they may repeat twice. Dropping a file is now in the page test.
- `check.ts` had a function for numbers and a second one for words; each kind of rule now writes its own sentence.

## Not changed, and why
- Header cells have no `scope`: browsers work it out, and a guess would be wrong for tables without a head.
- The author's address and phone are not named among what is left out. SPEC.md says so.
- Lines with a different rule number and the same words stay two lines: they are two rules.
- 50 of the 797 rules are not carried (`notCovered` in `rules.json`).
- The page limit went from 45,000 to 46,000 bytes for the guards above.
- Not run here: Linux, Windows, Node 22 and 26, CodeQL, gitleaks, actionlint, zizmor, Scorecard, and any browser but Chrome.

## Final numbers (Mac, Node 24.7)
| Command | Result |
|---|---|
| `npm run check` | exit 0: lint, types, 912 tests in 13 files, lines 100%, branches 99.47%, package 38,894 bytes, page 44,655 bytes, 0 dependencies, install in an empty folder, page in Chrome |
| the same two official tests with `KEY_FOLDER` set to the held-back samples | 273 of 273 |
| `node_modules/.bin/stryker run --mutate src/core/<file>`, all 8 files in 15 pieces | 2,668 changes: 2,615 killed, 53 by time limit, 0 survived; 13 more could not run. 12 places where no test could see a change carry the reason |
| `npm audit`, `npm audit signatures` | 0 known holes, 247 signatures verified |

As a new user: packed, installed in an empty folder, `--help`, a care plan as text, `--check`, a folder and a missing file as input, and the library from a script. All as described.

Since the review: `--page` writes the page to standard output, and the page is now part of the package, which grew to about 85 kB for that. README, changelog and release kit were added.
