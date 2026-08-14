#!/usr/bin/env python3
"""Build a large, source-backed Naturquiz catalog from public APIs."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


INAT_API = "https://api.inaturalist.org/v1"
WIKI_API = "https://de.wikipedia.org/w/api.php"
PLACE_ID = 7207
USER_AGENT = "Naturquiz catalog builder (GitHub: michi-sxc/pflichtarten-trainer)"
GROUPS = {
    "plants": {"taxon_id": 47126, "limit": 3500, "group": "plant", "rank": "family", "min_count": 3},
    "birds": {"taxon_id": 3, "limit": 600, "group": "animal", "rank": "order", "min_count": 1, "bird": True},
    "insects": {"taxon_id": 47158, "limit": 4000, "group": "animal", "rank": "order", "min_count": 3, "insect": True},
}


class ApiClient:
    def __init__(self, cache_dir: Path):
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.last_inat_request = 0.0
        self.last_wiki_request = 0.0

    def json(self, url: str, cache_key: str, inaturalist: bool = False) -> dict:
        cache = self.cache_dir / f"{cache_key}.json"
        if cache.exists():
            return json.loads(cache.read_text(encoding="utf-8"))
        if inaturalist:
            wait = 1.05 - (time.monotonic() - self.last_inat_request)
            if wait > 0:
                time.sleep(wait)
            self.last_inat_request = time.monotonic()
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        for attempt in range(5):
            try:
                with urllib.request.urlopen(request, timeout=45) as response:
                    data = json.load(response)
                cache.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                return data
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(2 ** attempt)
        raise RuntimeError("unreachable")


def normalized(value: str) -> str:
    plain = unicodedata.normalize("NFKD", value or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", plain)


def existing_names(species_file: Path) -> tuple[set[str], set[str]]:
    text = species_file.read_text(encoding="utf-8")
    rows = re.findall(r'^\s*\["([^"]+)",\s*"([^"]+)"', text, flags=re.MULTILINE)
    return ({normalized(latin) for latin, _ in rows}, {normalized(german) for _, german in rows})


def chunks(items: list, size: int):
    for index in range(0, len(items), size):
        yield items[index:index + size]


def fetch_species_counts(client: ApiClient, key: str, config: dict) -> list[dict]:
    records = []
    pages = (config["limit"] + 199) // 200
    for page in range(1, pages + 1):
        params = urllib.parse.urlencode({
            "place_id": PLACE_ID,
            "taxon_id": config["taxon_id"],
            "rank": "species",
            "quality_grade": "research",
            "photos": "true",
            "captive": "false",
            "locale": "de",
            "preferred_place_id": PLACE_ID,
            "per_page": 200,
            "page": page,
        })
        data = client.json(f"{INAT_API}/observations/species_counts?{params}", f"counts-{key}-{page}", True)
        batch = data.get("results", [])
        records.extend(batch)
        print(f"{key}: {min(len(records), config['limit'])} / {min(data.get('total_results', 0), config['limit'])}")
        if len(batch) < 200 or len(records) >= config["limit"]:
            break
    return records[:config["limit"]]


def fetch_taxa(client: ApiClient, ids: list[int]) -> dict[int, dict]:
    result = {}
    # API rejects oversized multi-id paths even before its rate limit kicks in
    batches = list(chunks(ids, 30))
    for number, batch in enumerate(batches, 1):
        joined = ",".join(map(str, batch))
        params = urllib.parse.urlencode({"locale": "de", "preferred_place_id": PLACE_ID})
        digest = hashlib.sha1(joined.encode()).hexdigest()[:12]
        data = client.json(f"{INAT_API}/taxa/{joined}?{params}", f"taxa-{digest}", True)
        result.update({taxon["id"]: taxon for taxon in data.get("results", [])})
        print(f"taxonomy: {number} / {len(batches)} batches")
    return result


def shorten(text: str, limit: int = 330) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    if len(text) <= limit:
        return text
    cut = max(text.rfind(". ", 0, limit), text.rfind("; ", 0, limit))
    return text[:cut + 1 if cut > limit * 0.55 else limit].rstrip() + "…"


def fetch_wikipedia(client: ApiClient, taxa: list[dict]) -> dict[str, dict]:
    descriptions = {}
    names = [taxon["name"] for taxon in taxa]
    batches = list(chunks(names, 40))
    for number, batch in enumerate(batches, 1):
        params = urllib.parse.urlencode({
            "action": "query",
            "prop": "extracts|info|pageprops",
            "titles": "|".join(batch),
            "redirects": 1,
            "exintro": 1,
            "explaintext": 1,
            "inprop": "url",
            "format": "json",
            "formatversion": 2,
        })
        digest = hashlib.sha1("|".join(batch).encode()).hexdigest()[:12]
        wait = 1.05 - (time.monotonic() - client.last_wiki_request)
        if wait > 0:
            time.sleep(wait)
        client.last_wiki_request = time.monotonic()
        try:
            data = client.json(f"{WIKI_API}?{params}", f"wiki-{number}-{digest}")
        except urllib.error.HTTPError as error:
            if error.code != 429:
                raise
            print("wikipedia: rate limit reached; remaining species use sourced fallback descriptions")
            break
        query = data.get("query", {})
        aliases = {entry["from"]: entry["to"] for entry in query.get("normalized", [])}
        aliases.update({entry["from"]: entry["to"] for entry in query.get("redirects", [])})
        pages = {page.get("title"): page for page in query.get("pages", []) if not page.get("missing")}
        for name in batch:
            target = aliases.get(name, name)
            target = aliases.get(target, target)
            page = pages.get(target)
            if not page or "disambiguation" in page.get("pageprops", {}) or len(page.get("extract", "")) < 70:
                continue
            descriptions[name] = {
                "text": shorten(page["extract"]),
                "title": page["title"],
                "url": page.get("fullurl", ""),
            }
        print(f"wikipedia: {number} / {len(batches)} batches")
        time.sleep(0.12)
    return descriptions


def taxonomy_for(taxon: dict, rank: str, group: str) -> dict:
    match = next((entry for entry in taxon.get("ancestors", []) if entry.get("rank") == rank), None)
    if not match:
        fallback = {"plant": (47126, "Plantae", "Pflanzen"), "animal": (1, "Animalia", "Tiere")}[group]
        match = {"id": fallback[0], "name": fallback[1], "preferred_common_name": fallback[2]}
    return {
        "key": f"inat-{match['id']}",
        "latin": match["name"],
        "german": match.get("preferred_common_name") or match["name"],
        "group": group,
    }


def fallback_description(name: str, taxonomy: dict, count: int, config: dict) -> str:
    kind = "Pflanzenart" if config["group"] == "plant" else "Vogelart" if config.get("bird") else "Insektenart"
    observations = f"{count:,}".replace(",", ".")
    return (f"{kind} aus {taxonomy['german']} ({taxonomy['latin']}); "
            f"{observations} bei iNaturalist als Forschungsqualität geführte Fotobeobachtungen aus Deutschland.")


def compact_photo(photo: dict | None) -> dict | None:
    if not photo:
        return None
    return {
        "url": photo.get("url", ""),
        "medium_url": photo.get("medium_url", ""),
        "attribution": photo.get("attribution", "iNaturalist-Mitwirkende"),
    }


def build_catalog(root: Path, limits: dict[str, int], output: Path, refresh: bool) -> None:
    cache_dir = root / "tools" / "catalog-cache"
    if refresh and cache_dir.exists():
        for file in cache_dir.glob("*.json"):
            file.unlink()
    client = ApiClient(cache_dir)
    latin_existing, german_existing = existing_names(root / "species.js")
    raw = []
    for key, base in GROUPS.items():
        config = {**base, "limit": limits[key]}
        for row in fetch_species_counts(client, key, config):
            taxon = row.get("taxon") or {}
            german = taxon.get("preferred_common_name") or ""
            if row.get("count", 0) < config["min_count"] or not taxon.get("is_active", True) or taxon.get("provisional"):
                continue
            if normalized(taxon.get("name", "")) in latin_existing or german and normalized(german) in german_existing:
                continue
            raw.append({"key": key, "config": config, "count": row.get("count", 0), "taxon": taxon})

    details = fetch_taxa(client, [row["taxon"]["id"] for row in raw])
    wiki = fetch_wikipedia(client, [details.get(row["taxon"]["id"], row["taxon"]) for row in raw])
    items = []
    for row in raw:
        taxon = details.get(row["taxon"]["id"], row["taxon"])
        config = row["config"]
        classification = taxonomy_for(taxon, config["rank"], config["group"])
        common = taxon.get("preferred_common_name") or row["taxon"].get("preferred_common_name")
        source = wiki.get(taxon["name"])
        item = {
            "id": f"inat-{taxon['id']}",
            "group": config["group"],
            "kind": "species",
            "cluster": f"{config['group']}-{classification['key']}",
            "latin": taxon["name"],
            "german": common or taxon["name"],
            "latinAliases": [],
            "germanAliases": [],
            "scientificOnly": not bool(common),
            "bird": bool(config.get("bird")),
            "insect": bool(config.get("insect")),
            "taxonomy": classification,
            "observationsDE": row["count"],
            "description": source["text"] if source else fallback_description(taxon["name"], classification, row["count"], config),
            "descriptionSource": source["url"] if source else "https://www.inaturalist.org/observations?place_id=7207&taxon_id=" + str(taxon["id"]),
            "descriptionSourceName": "Wikipedia" if source else "iNaturalist",
            "descriptionLicense": "CC BY-SA 4.0" if source else "Beobachtungs- und Taxonomiedaten",
            "inaturalist": {
                "id": taxon["id"],
                "name": taxon["name"],
                "ancestor_ids": taxon.get("ancestor_ids", []),
                "default_photo": compact_photo(taxon.get("default_photo") or row["taxon"].get("default_photo")),
            },
        }
        items.append(item)

    items.sort(key=lambda item: (item["group"], item["german"].casefold(), item["latin"].casefold()))
    counts = {
        "plants": sum(item["group"] == "plant" for item in items),
        "birds": sum(item["bird"] for item in items),
        "insects": sum(item["insect"] for item in items),
        "wikipediaDescriptions": sum(item["descriptionSourceName"] == "Wikipedia" for item in items),
    }
    meta = {
        "generated": time.strftime("%Y-%m-%d"),
        "place": "Deutschland",
        "placeId": PLACE_ID,
        "source": "iNaturalist species_counts + deutsche Wikipedia",
        "filters": "research grade, photos, wild/not captive, species rank",
        "counts": counts,
    }
    payload = (
        "// generated by tools/build-species-catalog.py; do not edit by hand\n"
        f"const GENERATED_CATALOG_META=Object.freeze({json.dumps(meta, ensure_ascii=False, separators=(',', ':'))});\n"
        f"const GENERATED_SPECIES=Object.freeze({json.dumps(items, ensure_ascii=False, separators=(',', ':'))});\n"
    )
    output.write_text(payload, encoding="utf-8", newline="\n")
    print(f"wrote {len(items)} species to {output}")
    print(json.dumps(counts, ensure_ascii=False, indent=2))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plants", type=int, default=GROUPS["plants"]["limit"])
    parser.add_argument("--birds", type=int, default=GROUPS["birds"]["limit"])
    parser.add_argument("--insects", type=int, default=GROUPS["insects"]["limit"])
    parser.add_argument("--output", type=Path)
    parser.add_argument("--refresh", action="store_true", help="discard cached API responses")
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    project_root = Path(__file__).resolve().parent.parent
    destination = args.output or project_root / "catalog.js"
    build_catalog(project_root, {"plants": args.plants, "birds": args.birds, "insects": args.insects}, destination, args.refresh)
