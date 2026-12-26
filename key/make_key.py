"""Makes the answer key of the tests from the official files. See README.md beside this file."""

import hashlib
import io
import json
import re
import shutil
import tarfile
import urllib.request
from pathlib import Path

from lxml import etree

import schematron
import wreck

HERE = Path(__file__).parent
CACHE = HERE / "cache"
OUT = HERE.parent / "test" / "official"
SOURCES = json.loads((HERE / "sources.json").read_text())
V3 = "urn:hl7-org:v3"
CPT = b"2.16.840.1.113883.6.12"  # the American Medical Association's codes: not ours to copy
SHELL = (
    '<?xml version="1.0" encoding="UTF-8"?>\n<ClinicalDocument xmlns="urn:hl7-org:v3" '
    'xmlns:sdtc="urn:hl7-org:sdtc" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    "{}</ClinicalDocument>\n"
)


def main():
    folders = {name: fetch(name, source) for name, source in SOURCES.items()}
    rules = schematron.load(only(folders["schematron"], "validation/*.sch"))
    names = json.loads((HERE / "names.json").read_text())
    data = facts(rules, names)
    write(HERE.parent / "src" / "core" / "rules.json", data)
    covered = set(data["rules"])
    show = etree.XSLT(etree.parse(str(only(folders["stylesheet"], "CDA.xsl"))))

    shutil.rmtree(OUT / "samples", ignore_errors=True)
    wanted = set((HERE / "samples.txt").read_text().splitlines())
    samples = [*hl7_samples(folders["hl7-examples"]), *onc_samples(folders["onc-samples"])]
    make([s for s in samples if s["source"] in wanted], OUT, show, rules, covered)


def fetch(name, source):
    """The repository at one commit. Commits are hashes, so the content cannot change."""
    folder = CACHE / name
    if not folder.exists():
        url = f"https://codeload.github.com/{source['repository']}/tar.gz/{source['commit']}"
        with urllib.request.urlopen(url, timeout=120) as answer:
            archive = tarfile.open(fileobj=io.BytesIO(answer.read()))
        archive.extractall(folder, filter="data") if hasattr(tarfile, "data_filter") else archive.extractall(folder)
    return next(folder.iterdir())


def only(folder, pattern):
    [found] = folder.glob(pattern)
    return found


def digest(data):
    return hashlib.sha256(data).hexdigest()


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def hl7_samples(folder):
    for path in sorted(p for p in folder.rglob("*") if p.suffix.lower() == ".xml"):
        data = path.read_bytes()
        source = path.relative_to(folder).as_posix()
        root = root_of(data)
        if CPT in data or root is None:
            continue
        text = data.decode("utf-8-sig")
        if root != "ClinicalDocument":
            body = re.sub(r"^\s*<\?xml.*?\?>", "", text, flags=re.S)
            if root == "section":
                body = f"<component>{body}</component>"
            elif root != "component" or "<section" not in body:
                continue
            if "<structuredBody" not in body:
                body = f"<component><structuredBody>{body}</structuredBody></component>"
            data = SHELL.format(body).encode()
        yield {
            "name": slug(re.sub(r"_?2\.16\.840[\d.]*", "", source.rsplit(".", 1)[0]))[:70].strip("-")
            + "-" + digest(source.encode())[:4],
            "source": f"HL7/C-CDA-Examples/{source}",
            "wrapped": root != "ClinicalDocument",
            "data": data,
        }


def root_of(data):
    """The name of the outermost element, also for pieces whose prefixes are not declared."""
    found = re.search(rb"<(?:\w+:)?(\w+)", re.sub(rb"<!--.*?-->|<\?.*?\?>", b"", data, flags=re.S))
    return found and found[1].decode()


def onc_samples(folder):
    for path in sorted(folder.rglob("*.xml")):
        source = path.relative_to(folder).as_posix()
        data = path.read_bytes()
        yield {
            "name": "onc-" + slug(path.stem),
            "source": f"onc-healthit/2015-certification-ccda-testdata/{source}",
            "wrapped": False,
            "data": data,
        }


def make(samples, folder, show, rules, covered):
    files = folder / "samples"
    files.mkdir(parents=True, exist_ok=True)
    index, wrecked = [], []
    for sample in samples:
        data = sample["data"]
        (files / f"{sample['name']}.xml").write_bytes(data)
        case = {k: sample[k] for k in ("name", "source", "wrapped")} | {"sha256": digest(data)}
        try:
            tree = etree.fromstring(data, etree.XMLParser(resolve_entities=False, no_network=True))
        except etree.XMLSyntaxError as problem:
            index.append(case | {"wellFormed": False, "line": problem.lineno})
            continue
        case |= {"wellFormed": True, "tree": tree_facts(tree)}
        if tree.tag != f"{{{V3}}}ClinicalDocument":
            index.append(case | {"clinicalDocument": False})
            continue
        case |= {"clinicalDocument": True, "sections": reading(tree, show)}
        case["failures"] = [list(f) for f in schematron.failures(tree, rules, covered)]
        index.append(case)
        if not sample["wrapped"] and len(data) < 130_000:
            wrecked += wreck.cases(sample["name"], data, rules, covered)
    write(folder / "key.json", {"samples": index, "wrecked": wrecked})
    seen = {r for c in index for _, r in c.get("failures", [])} | {r for c in wrecked for _, r in c["failures"]}
    print(f"{folder.name}: {len(index)} samples, {sum(len(c.get('sections', [])) for c in index)} sections, "
          f"{len(wrecked)} damaged copies, {len(seen)} of {len(covered)} rules broken at least once")


def tree_facts(tree):
    elements = [e for e in tree.iter() if isinstance(e.tag, str)]
    return {
        "elements": len(elements),
        "attributes": sum(len(e.attrib) for e in elements),
        "text": digest(tree.xpath("string(/)").encode()),
        "names": digest("\n".join(e.tag for e in elements).encode()),
    }


BLOCKS = {"p", "div", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "br", "pre"}
BLANK = re.compile("[ \t\r\n\u00a0]+")


def reading(tree, show):
    """What HL7's own stylesheet shows of each section: title, pieces of text, rows, cells, items."""
    page = show(tree)
    result = []
    for section, div in pairs(tree, page.xpath("//*[local-name()='div' and @class='section']")):
        title = section.find(f"{{{V3}}}title")
        text = section.find(f"{{{V3}}}text")
        heading = div.xpath("*[@class='section-title']/*[local-name()='h3']")[0]
        body = div.xpath("*[@class='section-content']/*[@class='section-body']")[0]
        pieces, counts = flatten(body)
        # The stylesheet writes its own words around pictures: those sections are left to other tests.
        pictures = text is not None and any(True for _ in text.iter(f"{{{V3}}}renderMultiMedia"))
        result.append({
            "title": None if title is None else heading_text(title, heading),
            "text": None if pictures else pieces,
            **counts,
        })
    return result


def heading_text(title, heading):
    """The stylesheet turns a line end inside a title into the letter "b" (it calls translate() with
    "<br/>"), so such a title is taken from the file."""
    source = "".join(title.itertext())
    shown = source if "\n" in source.strip() else "".join(heading.itertext())
    return BLANK.sub(" ", shown).strip(" ")


def pairs(tree, shown):
    sections = [
        s for s in tree.iter(f"{{{V3}}}section")
        if etree.QName(s.getparent()).localname == "component"
    ]
    if len(sections) != len(shown):
        raise ValueError(f"{len(sections)} sections, {len(shown)} shown: {etree.tostring(shown[0] if shown else tree)[:1500]}")
    return list(zip(sections, shown))


def flatten(body):
    pieces, counts = [""], {"rows": 0, "cells": 0, "items": 0}

    def walk(node):
        if not isinstance(node.tag, str):
            return
        name = etree.QName(node).localname
        if node.get("class") == "section":
            return
        counts["rows"] += name == "tr"
        counts["cells"] += name in ("td", "th")
        counts["items"] += name == "li"
        if name in BLOCKS:
            pieces.append("")
        pieces[-1] += node.text or ""
        for child in node:
            walk(child)
            pieces[-1] += child.tail or ""
        if name in BLOCKS:
            pieces.append("")

    walk(body)
    clean = [BLANK.sub(" ", p).strip(" ") for p in pieces]
    return [p for p in clean if p], counts


def facts(templates, names):
    rules, listed, left = {}, [], set()
    for (of, root, extension), tests in templates.items():
        kept = []
        for name, test in tests.items():
            fact = schematron.fact(test)
            if fact:
                rules[name] = fact
                kept.append(name)
            else:
                left.add(name)
        listed.append({"of": of, "template": root, "extension": extension or "",
                       "name": names.get(root, ""), "rules": kept})
    inside = {s["template"] for r in rules.values() for s in r.get("holding", []) if isinstance(s, dict) and "template" in s}
    return {"release": "C-CDA R2.1", "rules": rules, "templates": listed, "notCovered": sorted(left),
            "names": {root: names[root] for root in sorted(inside) if root in names}}


def write(path, data):
    """JSON with one line for each case, so that a change shows as a small difference."""
    def line(value):
        return json.dumps(value, ensure_ascii=False)

    parts = []
    for key, value in data.items():
        if isinstance(value, list):
            inner = ",\n".join(line(v) for v in value)
            parts.append(f"{line(key)}: [\n{inner}\n]")
        elif isinstance(value, dict):
            inner = ",\n".join(f"{line(k)}: {line(v)}" for k, v in value.items())
            parts.append(f"{line(key)}: {{\n{inner}\n}}")
        else:
            parts.append(f"{line(key)}: {line(value)}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{\n" + ",\n".join(parts) + "\n}\n")


if __name__ == "__main__":
    main()
