"""Damages official documents on purpose: takes out one element or changes one attribute at a time."""

import re

from lxml import etree

import schematron

TOKEN = re.compile(rb"<!--.*?-->|<\?.*?\?>|<!\[CDATA\[.*?\]\]>|<(/?)([\w:]+)((?:[^>\"']|\"[^\"]*\"|'[^']*')*?)(/?)>", re.S)
ATTRIBUTE = re.compile(rb"\s(code|codeSystem|root|classCode|typeCode|moodCode)=(\"[^\"]*\"|'[^']*')")
NARRATIVE = (b"text", b"entry")


def spans(data):
    """(depth, name, from, to, end of the start tag) of the elements outside narrative and entries."""
    stack, found, silent = [], [], 0
    for match in TOKEN.finditer(data):
        closing, name, _, empty = match.groups()
        if name is None:
            continue
        if closing:
            at, opened, end = stack.pop()
            if opened in NARRATIVE:
                silent -= 1
            if not silent:
                found.append((len(stack), opened, at, match.end(), end))
            continue
        if empty:
            if not silent:
                found.append((len(stack), name, match.start(), match.end(), match.end()))
            continue
        stack.append((match.start(), name, match.end()))
        if name in NARRATIVE:
            silent += 1
    return sorted(found, key=lambda s: s[2])


def cases(name, data, templates, covered):
    """One damaged copy for every new set of broken rules. Offsets count bytes."""
    parser = etree.XMLParser(resolve_entities=False)
    before = set(schematron.failures(etree.fromstring(data, parser), templates, covered))
    changes = []
    for depth, _, start, end, tag_end in spans(data):
        if depth:
            changes.append((start, end, ""))
        changes += [
            (start + a.start(2) + 1, start + a.end(2) - 1, "x")
            for a in ATTRIBUTE.finditer(data[start:tag_end])
        ]
    result, seen = [], set()
    for start, end, instead in changes:
        copy = data[:start] + instead.encode() + data[end:]
        broken = schematron.failures(etree.fromstring(copy, parser), templates, covered)
        new = frozenset(rule for place, rule in broken if (place, rule) not in before)
        if new and not new <= seen:
            seen |= new
            result.append({"sample": name, "from": start, "to": end, "instead": instead,
                           "failures": [list(b) for b in broken]})
    return result
