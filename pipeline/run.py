"""Run the whole BeatPlan offline pipeline in order: `npm run data:prep`.

Network steps (Nominatim, Overpass) read their caches in data/cache and data/processed; only a cache miss makes a
request, rate-limited with a real User-Agent. Nothing here is ever called from the live site.
Resume from a step with `--from <n>` (1-based), e.g. `--from 6` to rebuild only plans and street positions.
"""
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY = sys.executable
TSX = ["npx", "tsx", "scripts/build-plans.ts"]

STEPS = [
    ("Bangalore: clean, de-duplicate, segment, propensity model, ICP score", [PY, "pipeline/prep_india.py"]),
    ("Bangalore: geocode unique localities (Nominatim, cached)", [PY, "pipeline/geocode_localities.py"]),
    ("UAE beyond Dubai: OpenStreetMap pull (Overpass, cached)", [PY, "pipeline/fetch_osm.py"]),
    ("Riyadh + UAE: ICP score and planning grid", [PY, "pipeline/prep_gcc.py"]),
    ("Assemble tables", [PY, "pipeline/build_tables.py"]),
    ("Territories + estimated beat plans, pass 1 (chooses the beat accounts)", TSX),
    ("Street-level positions for beat accounts (Nominatim, cached)", [PY, "pipeline/geocode_addresses.py"]),
    ("Assemble tables with street positions", [PY, "pipeline/build_tables.py"]),
    ("Beat plans on street positions, pass 2", TSX),
]


def main():
    start = 1
    if "--from" in sys.argv:
        start = int(sys.argv[sys.argv.index("--from") + 1])
    t_all = time.time()
    for i, (title, cmd) in enumerate(STEPS, 1):
        if i < start:
            continue
        print(f"\n=== [{i}/{len(STEPS)}] {title}", flush=True)
        t0 = time.time()
        r = subprocess.run(cmd, cwd=ROOT)
        if r.returncode != 0:
            print(f"Step {i} failed (exit {r.returncode}). Fix it, then resume with: npm run data:prep -- --from {i}")
            sys.exit(r.returncode)
        print(f"    done in {time.time() - t0:.0f}s", flush=True)
    print(f"\nPipeline finished in {time.time() - t_all:.0f}s. Next: npm run db:load")


if __name__ == "__main__":
    main()
