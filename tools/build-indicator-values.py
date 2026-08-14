"""Build the compact browser lookup from Tichý et al. (2023)."""

import json
import re
import sys
from pathlib import Path

from openpyxl import load_workbook


def key(name):
    return re.sub(r"\s+", " ", str(name).strip().lower()).replace(" agg.", " aggr.")


def value(raw):
    if raw is None or str(raw).upper() == "NA":
        return None
    if str(raw).lower() == "x":
        return "x"
    number = float(raw)
    return int(number) if number.is_integer() else round(number, 2)


def main(source, target):
    workbook = load_workbook(source, read_only=True, data_only=True)
    sheet = workbook["Tab-IVs-Tichy-et-al2023"]
    rows = {}
    for row in sheet.iter_rows(min_row=3, values_only=True):
        if not row[1]:
            continue
        rows[key(row[1])] = [value(item) for item in row[2:8]]

    aliases = {}
    for row in workbook["Tab-OriginalNamesValues"].iter_rows(min_row=2, values_only=True):
        if not row[3] or not row[4]:
            continue
        alias, accepted = key(row[3]), key(row[4])
        if alias not in rows and accepted in rows:
            aliases.setdefault(alias, accepted)

    payload = json.dumps(rows, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    alias_payload = json.dumps(aliases, ensure_ascii=False, separators=(",", ":"))
    Path(target).write_text(
        "// generated from Tichý et al. 2023, CC BY 4.0\n"
        "const PLANT_INDICATOR_META=Object.freeze({"
        'title:"Ellenberg-type indicator values for European vascular plant species",'
        'authors:"Tichý et al. (2023)",version:"2.0",license:"CC BY 4.0",'
        'url:"https://doi.org/10.5281/zenodo.7427088"});\n'
        f"const PLANT_INDICATORS=Object.freeze({payload});\n"
        f"const PLANT_INDICATOR_ALIASES=Object.freeze({alias_payload});\n",
        encoding="utf-8",
    )
    print(f"{len(rows)} taxa + {len(aliases)} aliases -> {target}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: build-indicator-values.py SOURCE.xlsx TARGET.js")
    main(sys.argv[1], sys.argv[2])
