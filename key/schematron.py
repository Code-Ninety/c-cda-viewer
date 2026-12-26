"""Reads HL7's Schematron for C-CDA R2.1: runs it, and turns the simple rules into plain facts."""

import re

from lxml import etree

NS = {
    "cda": "urn:hl7-org:v3",
    "sdtc": "urn:hl7-org:sdtc",
    "xsi": "http://www.w3.org/2001/XMLSchema-instance",
    "voc": "http://www.lantanagroup.com/voc",
}
SCH = {"s": "http://purl.oclc.org/dsdl/schematron"}
TEMPLATE = r"cda:templateId\[@root='([^']+)'(?: and @extension='([^']+)'| and not\(@extension\)|\]\[@extension='([^']+)')?\]"
CONTEXT = re.compile(rf"^cda:(ClinicalDocument|section)\[{TEMPLATE}\]$")
ALWAYS = re.compile(r"^(\.|not\(tested\w*\))$")


def load(path):
    """Every error-level rule whose context is a whole document or a section, by template."""
    tree = etree.parse(str(path))
    abstract = {r.get("id"): r for r in tree.iterfind(".//s:rule[@abstract='true']", SCH)}

    def tests(rule):
        found = [(a.get("id")[2:], a.get("test").strip()) for a in rule.iterfind("s:assert", SCH)]
        for extends in rule.iterfind("s:extends", SCH):
            found += tests(abstract[extends.get("rule")])
        return found

    templates = {}
    for pattern in tree.iterfind(".//s:pattern", SCH):
        if not pattern.get("id").endswith("-errors"):
            continue
        for rule in pattern.iterfind("s:rule[@context]", SCH):
            context = CONTEXT.match(rule.get("context"))
            if context:
                of, root, one, other = context.groups()
                key = (of, root, one or other)
                kept = [t for t in tests(rule) if not ALWAYS.match(t[1])]
                templates.setdefault(key, {}).update(kept)
    return templates


def failures(tree, templates, only=None):
    """(path of the element, rule) for every rule of the Schematron that the document breaks."""
    found = set()
    compiled = failures.cache
    for (of, root, extension), rules in templates.items():
        more = f"@extension='{extension}'" if extension else "not(@extension)"
        xpath = f"//cda:{of}[cda:templateId[@root='{root}' and {more}]]"
        for node in tree.xpath(xpath, namespaces=NS):
            for name, test in rules.items():
                if only is not None and name not in only:
                    continue
                if test not in compiled:
                    compiled[test] = etree.XPath(f"boolean({test})", namespaces=NS)
                if not compiled[test](node):
                    found.add((place(node), name))
    return sorted(found)


failures.cache = {}


def place(node):
    """/ClinicalDocument/component/structuredBody/component[3]/section, counting from 1."""
    steps = []
    while node is not None:
        parent = node.getparent()
        name = etree.QName(node).localname
        if parent is not None:
            same = [c for c in parent.iterchildren(node.tag)]
            if len(same) > 1:
                name += f"[{same.index(node) + 1}]"
        steps.append(name)
        node = parent
    return "/" + "/".join(reversed(steps))


# --- facts -------------------------------------------------------------------------------------

STEP = re.compile(r"(cda|sdtc):([A-Za-z]+)((?:\[[^\[\]]*(?:\[[^\]]*\][^\[\]]*)*\])*)$")
ATTRIBUTE = re.compile(r"^@(\w+)(?:='([^']*)')?$")


def split(text, separator):
    """Splits at a separator that stands outside all brackets."""
    parts, depth, start = [], 0, 0
    for at, sign in enumerate(text):
        depth += (sign in "([") - (sign in ")]")
        if depth == 0 and text.startswith(separator, at):
            parts.append(text[start:at])
            start = at + len(separator)
    return [*parts, text[start:]]


def step(text):
    found = STEP.match(text.strip())
    if not found:
        return None
    prefix, name, rest = found.groups()
    result = {"name": name}
    if prefix == "sdtc":
        result["sdtc"] = True
    template = re.fullmatch(rf"\[{TEMPLATE}\]", rest)
    if template:
        root, one, other = template.groups()
        return {**result, "template": root, "extension": one or other or ""}
    attributes = {}
    for predicate in split(rest.replace("][", "]\n["), "\n") if rest else []:
        for part in predicate[1:-1].split(" and "):
            attribute = ATTRIBUTE.match(part.strip())
            if not attribute:
                return None
            attributes[attribute[1]] = attribute[2]
    if name == "templateId":
        return None
    if attributes:
        result["attributes"] = attributes
    return result


def path(text):
    steps = [step(part) for part in split(text.strip(), "/")]
    if None in steps:
        return None
    return [s["name"] if len(s) == 1 else s for s in steps]


COUNT = re.compile(r"^count\((.+)\)\s*(=\s*1|>\s*0)$")
COMPARE = re.compile(r"^count\(([^|()]+)\)\s*(<=|=)\s*count\(([^|()]+)\)$")
HOLDING = re.compile(r"^(.+)\[count\((.+)\)=1\]$")
ENTRIES = re.compile(
    r"^\(\(count\(@nullFlavor\)=1\) or \((count\(cda:entry.+\) > 0)\)\) and\s+"
    r"\(not\(\(count\(@nullFlavor\)=1\) and\s+\(count\(cda:entry\) > 0\)\)\)$"
)
OWN = re.compile(rf"^count\({TEMPLATE}\)=1$")


def counted(text):
    """count(a)=1, count(a[count(b)=1]) > 0 and their like."""
    found = COUNT.match(text)
    if not found:
        return None
    inner, amount = found.groups()
    fact = {"is": "one" if "=" in amount else "some"}
    holding = HOLDING.match(inner)
    if holding:
        inner, held = holding.groups()
        fact["holding"] = path(held)
        if fact["holding"] is None:
            return None
    fact["count"] = path(inner)
    return None if fact["count"] is None else fact


def fact(test):
    """The rule as data, or None when it is not of a simple form."""
    own = OWN.match(test)
    if own:
        root, one, other = own.groups()
        return {"kind": "template", "template": root, "extension": one or other or ""}
    entries = ENTRIES.match(test)
    if entries:
        inner = counted(entries[1])
        return inner and {"kind": "entries", **inner}
    compare = COMPARE.match(test)
    if compare:
        left, sign, right = path(compare[1]), compare[2], path(compare[3])
        if left and right:
            return {"kind": "compare", "count": left, "is": "same" if sign == "=" else "atMost", "other": right}
        return None
    result = {"kind": "count"}
    guard = re.match(r"^not\(([^()]+)\) or (.+)$", test)
    if guard:
        result["if"] = path(guard[1])
        test = guard[2]
        if result["if"] is None:
            return None
    whole = counted(test)
    if whole:
        return {**result, **whole}
    outer = re.match(r"^(.+?)\[(count\(.+\)\s*(?:=1|> 0))\]$", test)
    if outer:
        within, inner = path(outer[1]), counted(outer[2])
        return {**result, "in": within, **inner} if within and inner else None
    there = path(test)
    return {**result, "count": there, "is": "some"} if there else None
