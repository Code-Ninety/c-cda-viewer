"""Asks a second program: lxml's copy of the ISO Schematron skeleton must break the same rules.

    python cross_check.py [number of samples]
"""

import json
import sys

from lxml import etree, isoschematron

from make_key import CACHE, OUT
from schematron import SCH


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else None
    covered = set(json.loads((OUT.parents[1] / "src/core/rules.json").read_text())["rules"])
    [path] = CACHE.glob("schematron/*/validation/*.sch")
    schema = etree.parse(str(path))
    for rule in schema.iterfind(".//s:rule", SCH):  # leave the vocabulary file and the rest out
        for test in list(rule.iterfind("s:assert", SCH)):
            if (test.get("id") or "")[2:] not in covered:
                rule.remove(test)
    judge = isoschematron.Schematron(schema, phase="errors", store_report=True, validate_schema=False)
    samples = json.loads((OUT / "key.json").read_text())["samples"]
    samples = [s for s in samples if s.get("clinicalDocument")][:limit]
    different = 0
    for sample in samples:
        judge.validate(etree.parse(str(OUT / "samples" / f"{sample['name']}.xml")))
        broken = {
            (test.get("id") or "")[2:]
            for test in judge.validation_report.iter("{http://purl.oclc.org/dsdl/svrl}failed-assert")
        } & covered
        ours = {rule for _, rule in sample["failures"]}
        if broken != ours:
            different += 1
            print(sample["name"], "only ISO:", sorted(broken - ours)[:9], "only key:", sorted(ours - broken)[:9])
    print(f"{len(samples)} samples, {different} different")
    return different > 0


if __name__ == "__main__":
    sys.exit(main())
