"""Lists the W3C XML conformance tests with the answer a reader without DTDs has to give.

The files themselves are not copied (see NOTICE.md): the tests fetch the archive at a fixed hash.

    python xml_tests.py ARCHIVE.tar.gz
"""

import hashlib
import json
import re
import sys
import tarfile
import tempfile
from collections import Counter
from pathlib import Path

from lxml import etree

from make_key import OUT, write

URL = "https://www.w3.org/XML/Test/xmlts20130923.tar.gz"
BASE = "{http://www.w3.org/XML/1998/namespace}base"


def main():
    archive = Path(sys.argv[1])
    with tempfile.TemporaryDirectory() as folder:
        tarfile.open(archive).extractall(folder)
        root = Path(folder).resolve() / "xmlconf"
        parser = etree.XMLParser(load_dtd=True, no_network=True, resolve_entities=True)
        catalog = etree.parse(str(root / "xmlconf.xml"), parser)
        cases, seen, doubts = [], set(), []
        for test in catalog.iter("TEST"):
            path = root
            for parent in reversed([test, *test.iterancestors()]):
                path = path / parent.get(BASE, "")
            path = (path / test.get("URI")).resolve()
            if not path.exists() or path in seen:
                continue
            seen.add(path)
            data = path.read_bytes()
            answer = expected(test, data)
            if answer is None:
                continue
            name = path.relative_to(root.parent).as_posix()
            cases.append([name, answer])
            if b"DOCTYPE" not in data.replace(b"\0", b"") and agrees(data) != (answer == "accept"):
                doubts.append((name, answer))
    write(OUT / "xml-tests.json", {
        "url": URL,
        "sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
        "cases": cases,
    })
    print(Counter(answer for _, answer in cases))
    print("libxml2 says otherwise:", doubts)


def expected(test, data):
    plain = data.decode("utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "latin-1", "replace")
    if "1.1" in (test.get("RECOMMENDATION") or "") and "<!DOCTYPE" in plain:
        return "refuse"  # written for XML 1.1: some break a rule of XML 1.0 before the DOCTYPE
    if "version='1.1'" in plain or 'version="1.1"' in plain:
        return "refuse"
    # The word can also stand in a comment, a CDATA section or an instruction.
    if "<!DOCTYPE" in re.sub(r"<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>", "", plain, flags=re.S):
        return "refuse doctype" if test.get("TYPE") != "not-wf" else "refuse"
    fifth = "5" in test.get("EDITION", "5").split()
    if not fifth or "1.1" in (test.get("RECOMMENDATION") or "") or test.get("TYPE") == "error":
        return None
    if test.get("TYPE") == "not-wf":
        return "refuse"
    return None if test.get("NAMESPACE") == "no" else "accept"


def agrees(data):
    try:
        etree.fromstring(data, etree.XMLParser(resolve_entities=False))
        return True
    except etree.XMLSyntaxError:
        return False


if __name__ == "__main__":
    main()
