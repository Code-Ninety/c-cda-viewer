# CDA viewer for C-CDA health records

[![Tests](https://github.com/Code-Ninety/c-cda-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/Code-Ninety/c-cda-viewer/actions/workflows/ci.yml) [![Security](https://github.com/Code-Ninety/c-cda-viewer/actions/workflows/security.yml/badge.svg)](https://github.com/Code-Ninety/c-cda-viewer/actions/workflows/security.yml)

This CDA viewer opens a US health record in the C-CDA format (a `.xml` file, also written CCDA) in your browser, shows it section by section, and sends nothing anywhere.

It is for people who downloaded their own record or received one and want to read it, and for developers who write or test C-CDA files. You need Node.js 22 or newer to get it. It has no other dependencies, no account and no server.

## Try it

This writes the viewer as one HTML file:

```bash
npx c-cda-viewer --page > viewer.html
```

Open `viewer.html` in your browser and press "Show an example", or choose a file of your own. The page works without a network connection, and you can pass the file on to someone who has no Node.js.

![A section of the example record: a table of allergies, and below it five marks for references that lead nowhere](https://raw.githubusercontent.com/Code-Ninety/c-cda-viewer/main/docs/record.png)

What is missing, cannot be read or is left out gets a mark at its place. In the picture, the coded data points to five texts that are not in the file.

## Read a record in the terminal

This fetches a care plan that the US health IT office (ONC) made with faults on purpose, with an invented patient:

```bash
curl -sSLo record.xml "https://raw.githubusercontent.com/onc-healthit/2015-certification-ccda-testdata/4ac99c52ac99c998055c72c3120c52b10a29ebe7/Receiver%20SUT%20Test%20Data/NegativeTesting_CarePlan/NT_CP_Sample2_r21_v4.xml"
npx c-cda-viewer record.xml
```

The last two of its four sections:

```text
== Interventions Section ==
Planned Intervention | Status | Date
Elevate head of bed | active | September 2, 2013
Oxygen administration by nasal cannula | active | September 1, 2013
pulse oximetry monitoring | active | September 3, 2013
Completed Intervention | Status | Date
Elevate head of bed | completed | August 1, 2013

== Health Status Evaluations/Outcomes Section ==
Item | Outcome | Date
Pulse oximetry | 95% | August 6, 2013
```

## Check a record

```bash
npx c-cda-viewer --check record.xml
```

```text
record.xml:433:5: section must have at least one entry with a Health Concern Act (2.16.840.1.113883.10.20.22.4.132), or a nullFlavor and no entry. [1198-30768-c]
record.xml:433:5: section must have a code with code="75310-3". [1198-28807]
record.xml:736:5: section must have a code with code="61146-7". [1098-29587]
record.xml:1237:5: section must have a code with code="11383-7". [1098-29581]
record.xml: 4 findings in 5 templates. This is a basic check, not a certification.
```

Each line gives the place in the file and HL7's number of the rule. The page shows the same check below the record.

The exit code is 0 when nothing was found, 1 when something was, and 2 when a file could not be read or its document type has no rules here. `--json` writes the record or the check for a program to read, and `-` reads standard input.

## What it does not do

- It gives no medical advice, and a clean check is no certification.
- The check covers the document and its sections: 747 of the 797 error rules HL7 sets for them in release 2.1. It does not check the coded entries inside a section, the code lists or the XML schema. For those use the [ONC reference validator](https://github.com/onc-healthit/reference-ccda-validator), and before a certification always that one.
- Records of other releases are shown. Their document rules are not checked, and the tool says so.
- It does not compare the coded data with the text, so it cannot tell you that the two disagree.
- It names attached PDFs, pictures and links but does not open them.
- It does not change files or convert them to FHIR.
- If you want to turn records into HTML with XSLT, use [HL7's own stylesheet](https://github.com/HL7/CDA-core-xsl).
- The page has been tried in Chrome only.

## How we checked it

We compared it with what HL7 publishes:

- In 163 official samples from HL7 and ONC, every section has the same title and the same words as in HL7's stylesheet. Two differences are on purpose: a fault of the stylesheet with line breaks in titles is not copied, and in one sample a stray piece of text outside the table cells stands in a mark instead.
- On those samples, 623 damaged copies of them and 794 small records made from the rules, it breaks the same rules at the same places as HL7's Schematron. Each of the 747 rules is broken at least once.
- Of 2,568 files in the W3C's XML test set it reads the 73 it should read and refuses the 1589 that are not correct XML. The other 906 have a DOCTYPE, and it refuses those on purpose.

HL7's answers are stored in the repository, and [`key/README.md`](https://github.com/Code-Ninety/c-cda-viewer/blob/main/key/README.md) says how to make them again. To repeat the comparison, in under a minute (it downloads the W3C files, 640 kB):

```bash
git clone https://github.com/Code-Ninety/c-cda-viewer.git
cd c-cda-viewer
npm ci --ignore-scripts
npm run official
```

Machines check every change, and [anyone can read the runs](https://github.com/Code-Ninety/c-cda-viewer/actions):

- More than 900 tests, on Linux, macOS and Windows with Node.js 22, 24 and 26. They cover every line.
- Small faults, put into the core one at a time: the tests have to notice every one.
- The page in Chrome: it works and sends nothing.
- CodeQL, a search for secrets in the whole history, and an audit of the tools for known holes.

## How it handles files you do not trust

The XML reader is our own and small. It refuses any file with a DOCTYPE, so there are no external entities, and it stops at 50 MB, 200 levels or a million elements. Text from the file reaches the page only as text, never as markup, addresses or styles. The page carries a content security policy that blocks every request and every script but its own, and a test in Chrome watches that nothing is sent. Nothing is stored: when you close the page, the record is gone.

## Use it from JavaScript

```js
import { readFileSync } from 'node:fs';
import { checkDocument, readDocument, toText } from 'c-cda-viewer';

const record = readDocument(readFileSync('record.xml'));
console.log(toText(record));
console.log(checkDocument(record).findings);
```

`readDocument` also takes a string and works in the browser. It throws a `ReadError` with line and column when the file is not a C-CDA record.

## Help and licence

[Issues](https://github.com/Code-Ninety/c-cda-viewer/issues) | [Changelog](https://github.com/Code-Ninety/c-cda-viewer/blob/main/CHANGELOG.md) | [Contributing](https://github.com/Code-Ninety/c-cda-viewer/blob/main/CONTRIBUTING.md) | [Security](https://github.com/Code-Ninety/c-cda-viewer/blob/main/SECURITY.md) | [MIT licence](https://github.com/Code-Ninety/c-cda-viewer/blob/main/LICENSE) | [Files of others](https://github.com/Code-Ninety/c-cda-viewer/blob/main/NOTICE.md)

Never attach a real health record to an issue. HL7, CDA and C-CDA are trademarks of Health Level Seven International, which neither made nor approved this tool.

Maintained by [Code Ninety, healthcare interoperability](https://codeninety.com/industries/healthcare)
