"""Read-only comparison of a Compass review ZIP with a single-client queue export.

No API access. Never infer approval or missing inventory from an unlinked slot.
No caption, image, provider token or customer data goes into the report.
"""
import csv
import hashlib
import io
import json
import sys
import zipfile
from collections import Counter
from datetime import date
from pathlib import Path


def unique(items, key):
    result = {}
    for row in items:
        value = key(row)
        if value in result:
            raise ValueError(f"Ambiguous entry for {value}. Reconcile duplicates first.")
        result[value] = row
    return result


def audit(archive, snapshot):
    def read(filename):
        with archive.open(filename) as source:
            return list(csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig", newline="")))

    names = [n for n in archive.namelist() if n.endswith("Review-Calendar.csv")]
    if len(names) != 1 or len(set(archive.namelist())) != len(archive.namelist()):
        raise ValueError("Expected one review calendar and unique filenames.")
    calendar = unique(read(names[0]), lambda r: (r["planned_date"], r["channel"]))
    checks = unique(read("Asset-Checksums.csv"), lambda r: (r["date"], r["platform"]))
    if not calendar or set(calendar) != set(checks):
        raise ValueError("Review calendar and checksum manifest differ.")
    slots = unique(snapshot["slots"], lambda r: r["id"])
    queued = unique(snapshot["queued"], lambda r: (r["day"], r["platform"]))
    counts = Counter()
    for (day, channel), row in calendar.items():
        weekday = date.fromisoformat(day).weekday()
        reel = channel == "facebook" and weekday in (1, 3)
        slot = slots.get(row["plan_id"])
        check = checks[day, channel]
        if not slot or slot["planned_date"] != day or slot["channel"] != channel:
            raise ValueError(f"{day} {channel} plan identity mismatch.")
        if (weekday > 4 or channel not in ("facebook", "google_business")
                or row["publish_time_ct"] != "10:00 AM Central"
                or row["asset"] != check["relative_asset"]
                or ("reel" in row["format"].lower()) != reel
                or row["asset"].lower().endswith(".mp4") != reel):
            raise ValueError(f"{day} {channel} unexpected date, format or time.")
        with archive.open(row["asset"]) as media:
            digest = hashlib.file_digest(media, "sha256").hexdigest()
        if digest != check["sha256"]:
            raise ValueError(f"{day} {channel} content changed.")
        counts["verified_assets"] += 1
        counts["reels" if reel else channel + "_stills"] += 1
        if slot.get("hold"):
            counts["preserve_hold"] += 1
        existing = queued.get((day, channel))
        if existing:
            matches = (existing.get("sha256") == digest and existing.get("caption") == row["review_copy"]
                       and existing.get("time") == "10:00" and existing.get("destination_verified") is True)
            counts["existing_match" if matches else "occupied_needs_review"] += 1
            if not slot.get("social_post_id"):
                counts["occupied_unlinked"] += 1
        else:
            counts["unconfirmed_check_provider"] += 1
    return dict(counts)


if __name__ == "__main__":
    with zipfile.ZipFile(sys.argv[1]) as packet:
        print(json.dumps(audit(packet, json.loads(Path(sys.argv[2]).read_text())), indent=2))
