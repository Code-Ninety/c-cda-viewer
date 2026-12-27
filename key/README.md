# How the answer key is made

The tests compare this tool with programs that HL7 publishes. `make_key.py` runs those programs on official samples and writes down what they say.

```sh
python3 -m venv .venv && .venv/bin/pip install lxml==6.1.3
.venv/bin/python make_key.py      # test/official/key.json, the samples, src/core/rules.json
.venv/bin/python synthetic.py     # test/official/synthetic.json
.venv/bin/python cross_check.py   # a second Schematron program must find the same
.venv/bin/python xml_tests.py xmlts20130923.tar.gz
```

- **Reading:** title, pieces of text, rows, cells and items of every section, as HL7's stylesheet `CDA.xsl` shows them. One correction: the stylesheet turns a line end in a title into the letter "b", so those titles come from the file.
- **Check:** the error rules of HL7's Schematron for C-CDA R2.1 whose context is a document or a section. `schematron.py` runs them and turns the simple ones into data. `cross_check.py` asks lxml's copy of the ISO Schematron skeleton.
- **Damaged copies:** `wreck.py` takes one element out of a sample or spoils one attribute, and keeps the copy when it breaks a rule not broken before.
- **Small records:** `synthetic.py` builds records from the rules themselves, with elements that fit, nearly fit, are missing or stand twice, and keeps those that break or hold a rule for the first time, or meet a kind of rule with new counts. Together they break every rule of `rules.json`.
- `samples.txt` lists the samples, `sources.json` the commits, `names.json` the template names.
