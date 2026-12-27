# Changelog

## [0.1.0] - 2026-12-27

First version.

- Page for the browser, one HTML file (`--page`): the sections of a C-CDA record, with marks for what is missing, cannot be read or is left out. It sends nothing.
- The same view as text or JSON on the command line.
- `--check`: 747 of the 797 error rules of HL7's Schematron for documents and sections of C-CDA R2.1, with line, column and rule number.
- Library for JavaScript and TypeScript: `readDocument`, `checkDocument`, `toText`.
