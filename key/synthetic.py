"""Makes small records that break the rules no sample breaks, and asks HL7's Schematron about each.

    python synthetic.py     # test/official/synthetic.json
"""

import json
import random
from xml.sax.saxutils import quoteattr

from lxml import etree

import schematron
from make_key import HERE, OUT, SHELL, SOURCES, fetch, only

ROUNDS = 80


def main():
    rules = schematron.load(only(fetch("schematron", SOURCES["schematron"]), "validation/*.sch"))
    data = json.loads((HERE.parent / "src" / "core" / "rules.json").read_text())
    dice = random.Random(3)
    kept, broken, held, seen = [], set(), set(), set()
    for template in data["templates"]:
        facts = {name: data["rules"][name] for name in template["rules"]}
        roots = [record(template, facts.values(), dice) for _ in range(ROUNDS)]
        for root in sorted(roots, key=lambda one: len(write(one))):
            text = whole(root)
            found = schematron.failures(etree.fromstring(text.encode()), rules, set(data["rules"]))
            fails = {rule for _, rule in found}
            holds = set(facts) - fails
            forms = {form(root, fact, name in fails) for name, fact in facts.items()}
            if fails <= broken and holds <= held and forms <= seen:
                continue
            seen |= forms
            broken |= fails
            held |= holds
            kept.append({"text": text, "failures": [list(one) for one in found]})
    (OUT / "synthetic.json").write_text(
        "[\n" + ",\n".join(json.dumps(one, ensure_ascii=False) for one in kept) + "\n]\n"
    )
    every = set(data["rules"])
    print(f"{len(kept)} records kept of {ROUNDS * len(data['templates'])}; broken {len(broken)}, held {len(held & every)} of {len(every)} rules")
    print("never broken:", sorted(every - broken), "never held:", sorted(every - held))


def record(template, facts, dice):
    """The template and, for each path its rules name, no, one or two elements that fit or nearly fit."""
    root = {"name": template["of"], "children": [own(template) for _ in range(dice.choice((1, 1, 1, 1, 2)))]}
    if template["of"] == "section" and dice.random() < 0.15:
        root["attributes"] = {"nullFlavor": "NI"}
    often = dice.choice((0.2, 0.6, 1))
    for fact in facts:
        if dice.random() > often:
            continue
        for key in ("if", "in", "count", "other"):
            if key not in fact:
                continue
            start = root
            if key == "count" and "in" in fact:
                start = dice.choice(follow(root, fact["in"]) or [root])
            for _ in range(dice.choice((0, 1, 1, 1, 2))):
                last = grow(start, fact[key], dice)
                if key == "count" and "holding" in fact:
                    for _ in range(dice.choice((0, 1, 1, 2))):
                        grow(last, fact["holding"], dice)
    return root


def whole(root):
    text = write(root)
    if root["name"] == "section":
        return SHELL.format(f"<component><structuredBody><component>{text}</component></structuredBody></component>")
    return SHELL.format("").replace("></ClinicalDocument>", ">" + text[len("<ClinicalDocument>"):])


def form(root, fact, broken):
    """The kind of rule and how often each of its paths is there, up to twice: every form is kept once."""
    paths = [key for key in ("if", "in", "count", "other", "holding") if key in fact]
    counts = []
    for key in paths:
        starts = follow(root, fact["in"]) if key == "count" and "in" in fact else [root]
        starts = follow(root, fact["count"]) if key == "holding" else starts
        counts.append(tuple(sorted({min(len(follow(one, fact[key])), 2) for one in starts})))
    empty = "nullFlavor" in root.get("attributes", {})
    return (fact["kind"], fact.get("is"), *paths, *counts, empty, broken)


def own(template):
    names = {"root": template["template"], "extension": template["extension"]}
    return {"name": "templateId", "attributes": {k: v for k, v in names.items() if v}}


def grow(at, path, dice):
    """Adds a path below an element. Its first steps are often shared with what is there."""
    for number, step in enumerate(path):
        step = {"name": step} if isinstance(step, str) else step
        there = [one for one in at["children"] if one["name"] == name_of(step)]
        if there and number < len(path) - 1 and dice.random() < 0.7:
            at = dice.choice(there)
            continue
        new = {"name": name_of(step), "children": [], "attributes": {}}
        for name, value in step.get("attributes", {}).items():
            if dice.random() < 0.85:
                new["attributes"][name] = "x" if value is None or dice.random() < 0.1 else value
        if "template" in step:
            extension = step["extension"] if dice.random() < 0.9 else "x"
            new["children"].append(own({"template": step["template"], "extension": extension}))
        at["children"].append(new)
        at = new
    return at


def follow(at, path):
    found = [at]
    for step in path:
        name = step if isinstance(step, str) else name_of(step)
        found = [one for above in found for one in above.get("children", []) if one["name"] == name]
    return found


def name_of(step):
    return f"sdtc:{step['name']}" if step.get("sdtc") else step["name"]


def write(element):
    attributes = "".join(f" {name}={quoteattr(value)}" for name, value in element.get("attributes", {}).items())
    inside = "".join(write(one) for one in element.get("children", []))
    return f"<{element['name']}{attributes}>{inside}</{element['name']}>"


if __name__ == "__main__":
    main()
