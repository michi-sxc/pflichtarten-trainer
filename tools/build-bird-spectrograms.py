#!/usr/bin/env python3
"""Pin licensed bird recordings and build local spectrogram images."""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import re
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path


INAT_API = "https://api.inaturalist.org/v1"
USER_AGENT = "Naturquiz audio builder (GitHub: michi-sxc/pflichtarten-trainer)"
OPEN_DERIVATIVE_LICENSES = {"cc0", "cc-by", "cc-by-sa", "cc-by-nc", "cc-by-nc-sa"}


def js_rows(source: str) -> list[list[str]]:
    return [re.findall(r'"((?:\\.|[^"\\])*)"', line) for line in source.splitlines()
            if line.lstrip().startswith('["')]


def manual_birds(species_file: Path) -> list[dict]:
    text = species_file.read_text(encoding="utf-8")
    animals = js_rows(text.split("const ANIMALS = [", 1)[1].split("];", 1)[0])
    extras = js_rows(text.split("const EXTRA_ANIMALS = [", 1)[1].split("];", 1)[0])
    start = next(index for index, row in enumerate(animals) if row[0] == "Podiceps cristatus")
    end = next(index for index, row in enumerate(animals) if row[0] == "Emberiza citrinella") + 1
    extra_end = next(index for index, row in enumerate(extras) if row[0] == "Leiopicus medius") + 1
    return [{"latin": row[0], "aliases": row[2].split("|") if len(row) > 2 and row[2] else []}
            for row in animals[start:end] + extras[:extra_end]]


def generated_birds(catalog_file: Path) -> list[dict]:
    line = catalog_file.read_text(encoding="utf-8").splitlines()[2]
    prefix = "const GENERATED_SPECIES=Object.freeze("
    items = json.loads(line[len(prefix):-2])
    return [{"latin": item["latin"], "aliases": item.get("latinAliases", []),
             "taxonId": item.get("inaturalist", {}).get("id")}
            for item in items if item.get("bird")]


def clean_name(value: str) -> str:
    return re.sub(r"\b(?:agg|aggr|kl|f)\.?\b", " ", value or "", flags=re.I).strip()


def js_name_key(value: str) -> str:
    return re.sub(r"[^\w\-]+", " ", clean_name(value), flags=re.UNICODE).strip().casefold()


class Client:
    def __init__(self, cache_dir: Path):
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.last_request = 0.0

    def observations(self, bird: dict) -> list[dict]:
        key = str(bird.get("taxonId") or hashlib.sha1(bird["latin"].encode()).hexdigest()[:14])
        cache = self.cache_dir / f"bird-sounds-{key}.json"
        if cache.exists():
            return json.loads(cache.read_text(encoding="utf-8")).get("results", [])
        params = {
            "sounds": "true", "quality_grade": "research", "order_by": "votes",
            "order": "desc", "per_page": 30,
        }
        params["taxon_id" if bird.get("taxonId") else "taxon_name"] = bird.get("taxonId") or clean_name(bird["latin"])
        wait = 1.05 - (time.monotonic() - self.last_request)
        if wait > 0:
            time.sleep(wait)
        self.last_request = time.monotonic()
        request = urllib.request.Request(f"{INAT_API}/observations?{urllib.parse.urlencode(params)}",
                                         headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=45) as response:
            data = json.load(response)
        cache.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return data.get("results", [])


def sound_candidates(bird: dict, observations: list[dict], count: int) -> list[dict]:
    expected = {clean_name(name).casefold() for name in [bird["latin"], *bird.get("aliases", [])]}
    found = []
    for observation in observations:
        if clean_name((observation.get("taxon") or {}).get("name", "")).casefold() not in expected:
            continue
        for sound in observation.get("sounds", []):
            license_code = str(sound.get("license_code") or "").casefold()
            if license_code not in OPEN_DERIVATIVE_LICENSES or not sound.get("file_url"):
                continue
            found.append({
                "id": sound["id"], "url": sound["file_url"].replace("http:", "https:"),
                "credit": sound.get("attribution") or "iNaturalist-Mitwirkende",
                "license": license_code.upper(),
                "link": observation.get("uri") or f"https://www.inaturalist.org/observations/{observation['id']}",
            })
            if len(found) >= count:
                return found
    return found


def render_spectrogram(ffmpeg: str, sound: dict, output: Path) -> bool:
    if output.exists():
        return True
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="naturquiz-audio-") as temp_dir:
        temp_path = Path(temp_dir) / ("recording" + (Path(urllib.parse.urlparse(sound["url"]).path).suffix or ".audio"))
        request = urllib.request.Request(sound["url"], headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=90) as response, temp_path.open("wb") as temp:
            while block := response.read(1024 * 1024):
                temp.write(block)
        command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(temp_path),
                   "-lavfi", "showspectrumpic=s=720x144:legend=disabled:scale=log:color=intensity,format=gray,negate,eq=contrast=2.4:brightness=0.05",
                   "-frames:v", "1", str(output)]
        return subprocess.run(command, check=False).returncode == 0 and output.exists()


def build_recording(ffmpeg: str, image_dir: Path, sound: dict) -> dict | None:
    image_name = f"inat-{sound['id']}.webp"
    if not render_spectrogram(ffmpeg, sound, image_dir / image_name):
        return None
    return {
        "url": sound["url"], "type": "Vogelstimme", "credit": sound["credit"],
        "link": sound["link"], "license": sound["license"], "confidence": 4,
        "canAnalyze": False, "spectrogramUrl": f"spectrograms/{image_name}",
    }


def build(root: Path, output: Path, image_dir: Path, ffmpeg: str, per_species: int, limit: int) -> None:
    birds = manual_birds(root / "species.js") + generated_birds(root / "catalog.js")
    birds = list({clean_name(bird["latin"]): bird for bird in birds}.values())[:limit or None]
    client = Client(root / "tools" / "catalog-cache")
    catalog = {}
    pending = {}
    # downloads and ffmpeg are independent, small pool keeps the media host load modest
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for index, bird in enumerate(birds, 1):
            try:
                candidates = sound_candidates(bird, client.observations(bird), per_species)
                pending[js_name_key(bird["latin"])] = [
                    pool.submit(build_recording, ffmpeg, image_dir, sound) for sound in candidates
                ]
            except Exception as error:
                print(f"warning: {bird['latin']}: {error}")
            print(f"bird audio: {index} / {len(birds)} queued")
        for index, (name, futures) in enumerate(pending.items(), 1):
            recordings = [result for future in futures if (result := future.result())]
            if recordings:
                catalog[name] = recordings
            print(f"bird spectra: {index} / {len(pending)} ({len(catalog)} species)")
    payload = ("// generated by tools/build-bird-spectrograms.py; do not edit by hand\n"
               f"const PRECOMPUTED_BIRD_SOUNDS=Object.freeze({json.dumps(catalog, ensure_ascii=False, separators=(',', ':'))});\n")
    output.write_text(payload, encoding="utf-8", newline="\n")
    print(f"wrote {sum(map(len, catalog.values()))} recordings for {len(catalog)} species")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--images", type=Path)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--per-species", type=int, default=2)
    parser.add_argument("--limit", type=int, default=0)
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    project_root = Path(__file__).resolve().parent.parent
    build(project_root, args.output or project_root / "bird-audio.js",
          args.images or project_root / "spectrograms", args.ffmpeg, args.per_species, args.limit)
