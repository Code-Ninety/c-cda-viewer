# Files and names of others

**In the package** (`rules.json`)
- Facts from HL7's Schematron for C-CDA R2.1 (HL7/CDA-ccda-2.1, commit 6d3ed96): rule numbers, element names, how many are allowed, template numbers. That repository names no licence, so no text of it is copied; the messages are ours.
- Template names from HL7's package `hl7.cda.us.ccda` 3.0.0, 4.0.0 and 5.0.0, which HL7 gives away under CC0-1.0.
- Codes of document and section types from LOINC (https://loinc.org), copyright Regenstrief Institute, Inc., used under the LOINC licence (https://loinc.org/license). LOINC is a trademark of Regenstrief Institute, Inc.

**In the repository only** (`test/official/`)
- Samples from HL7/C-CDA-Examples (commit ad5007a) and onc-healthit/2015-certification-ccda-testdata (commit 4ac99c5), both CC0-1.0. Pieces of records are wrapped in an empty record; `key.json` says which. Samples with CPT codes, which belong to the American Medical Association, are left out. The samples also hold codes from SNOMED CT, RxNorm, LOINC and others, which keep their owners' terms.
- `key.json`: what HL7's stylesheet (HL7/CDA-core-xsl, Apache-2.0, commit 22977c4) shows of these samples, and what HL7's Schematron finds in them. Neither program is copied.
- `xml-tests.json`: names and answers of the W3C XML conformance tests of 23 September 2013. The files are fetched at a fixed hash when the tests first run, because parts of them may only be passed on unchanged.

The people in the samples are invented. HL7, CDA and C-CDA are trademarks of Health Level Seven International, which neither made nor approved this tool.
