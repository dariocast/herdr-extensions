#!/usr/bin/env python3
"""Integration tests for mods/caccia/caccia-cli.py using a temporary harness fixture."""
import json
import os
import subprocess
import sys
import tempfile
import zipfile

CLI = os.path.join(os.path.dirname(os.path.abspath(__file__)), "caccia-cli.py")


def run_cli(*args):
    p = subprocess.run([sys.executable, CLI, *args], capture_output=True, text=True, check=False)
    assert p.returncode == 0, f"CLI failed ({args}): rc={p.returncode}\nstdout={p.stdout}\nstderr={p.stderr}"
    data = json.loads(p.stdout)
    assert data.get("ok") is True, f"CLI returned ok=false: {data}"
    return data


def build_fixture(root: str):
    os.makedirs(os.path.join(root, "materials", "geo", "cai", "tiles"), exist_ok=True)
    with open(os.path.join(root, "AGENTS.md"), "w", encoding="utf-8") as f:
        f.write("# AGENTS\n")

    places = [
        {"category": "toponimo", "name": "Monte Corbo", "norm": "montecorbo", "anagram_key": "bcemnooort", "len": 10, "place_type": "locality", "comune": "Sorrento", "address": None, "ele": 200, "lat": 40.619442, "lon": 14.349432, "cai_tiles": ["N18MontiLattarigeo_54.jpg"]},
        {"category": "toponimo", "name": "Via Lamma", "norm": "vialamma", "anagram_key": "aaallmmv", "len": 8, "place_type": "street", "comune": "Meta", "address": "Via Lamma", "ele": None, "lat": 40.642, "lon": 14.415, "cai_tiles": ["N18MontiLattarigeo_42.jpg"]},
        {"category": "torre", "name": "Torre di Crapolla", "norm": "torredicrapolla", "anagram_key": "aacdeilloorprrt", "len": 15, "place_type": "tower", "comune": "Massa Lubrense", "address": "Fiordo di Crapolla", "ele": 10, "lat": 40.598, "lon": 14.364, "cai_tiles": ["N18MontiLattarigeo_54.jpg"]},
    ]
    with open(os.path.join(root, "materials", "geo", "places_catalog.jsonl"), "w", encoding="utf-8") as f:
        for row in places:
            f.write(json.dumps(row) + "\n")

    tiles_idx = {
        "tiles": [
            {
                "id": "N18MontiLattarigeo_54",
                "file": "materials/geo/cai/tiles/N18MontiLattarigeo_54.jpg",
                "north": 40.63,
                "south": 40.59,
                "east": 14.38,
                "west": 14.34,
                "center_lat": 40.61,
                "center_lon": 14.36,
            }
        ]
    }
    with open(os.path.join(root, "materials", "geo", "cai", "tiles_index.json"), "w", encoding="utf-8") as f:
        json.dump(tiles_idx, f)

    with open(os.path.join(root, "materials", "geo", "cai", "tiles", "N18MontiLattarigeo_54.jpg"), "wb") as f:
        f.write(b"\xff\xd8\xff\xe0DUMMYJPEG")


def main():
    with tempfile.TemporaryDirectory() as tmp:
        harness = os.path.join(tmp, "harness")
        preview_dir = os.path.join(tmp, "preview")
        src_files = os.path.join(tmp, "src")
        os.makedirs(src_files)
        build_fixture(harness)

        # 1. init
        res = run_cli("init", "--harness", harness)
        assert res["has_agents_md"] is True
        assert res["has_catalog"] is True
        assert res["has_tiles"] is True
        assert res["tile_count"] == 1
        assert os.path.isfile(os.path.join(harness, ".gitignore"))

        # 2. create
        c1 = run_cli(
            "create",
            "--harness", harness,
            "--title", "Il Cestista",
            "--body", "VmlhIENyaXN0b2Zvcm8gQ29sb21ibywgTWV0YQ==\n#566961",
            "--preview-dir", preview_dir,
        )
        cid = c1["clue"]["id"]
        assert cid == "01-il-cestista"
        assert os.path.isfile(os.path.join(harness, "indizi", cid, "indizio.md"))
        assert os.path.isfile(os.path.join(harness, "indizi", cid, "notes.md"))
        assert os.path.isfile(os.path.join(harness, "indizi", cid, "triage.md"))

        # 3. list & get
        ls = run_cli("list", "--harness", harness)
        assert ls["active_id"] == cid
        assert len(ls["clues"]) == 1

        got = run_cli("get", "--harness", harness, "--id", cid, "--preview-dir", preview_dir)
        assert "Via Cristoforo Colombo, Meta" in got["clue"]["triage_md"]

        # 4. update (multiple Aiuti, human_hints, single vdr block)
        patch = json.dumps({
            "hints": [
                {"kind": "Aiuto 1", "text": "Cerca a Meta", "at": "2026-12-12T22:00:00Z"},
                {"kind": "Aiuto 2", "text": "Guarda i cestisti", "at": "2026-12-12T22:05:00Z"},
                {"kind": "Aiuto 3", "text": "Controlla gli anni 90", "at": "2026-12-12T22:08:00Z"},
            ],
            "human_hints": [
                {"text": "Forse il personaggio che sparisce indica VIA + cognome", "at": "2026-12-12T22:02:00Z"},
            ],
            "vdr": "Il riferimento è un cestista.\nLa sottrazione dal video indica Via Lamma.",
        })
        upd = run_cli("update", "--harness", harness, "--id", cid, "--json", patch)
        assert len(upd["clue"]["hints"]) == 3
        assert len(upd["clue"]["human_hints"]) == 1
        with open(os.path.join(harness, "indizi", cid, "indizio.md"), "r", encoding="utf-8") as f:
            imd = f.read()
        assert "Controlla gli anni 90" in imd
        assert "Forse il personaggio che sparisce" in imd
        assert "La sottrazione dal video indica Via Lamma." in imd

        # 5. add-files (text, SVG with hidden node + hex, ZIP with .git/HEAD) + triage
        txt_p = os.path.join(src_files, "nota.txt")
        with open(txt_p, "w", encoding="utf-8") as f:
            f.write("Solo\nUn\nRiferimento")
        svg_p = os.path.join(src_files, "schema.svg")
        with open(svg_p, "w", encoding="utf-8") as f:
            f.write('<svg xmlns="http://www.w3.org/2000/svg"><!-- segreto --><g id="hidden_layer" style="display:none"><text fill="#566961">ViaTest</text></g></svg>')
        zip_p = os.path.join(src_files, "pack.zip")
        with zipfile.ZipFile(zip_p, "w") as zf:
            zf.writestr(".git/HEAD", "ref: refs/heads/main\n")
            zf.writestr("readme.txt", "ciao")

        added = run_cli(
            "add-files",
            "--harness", harness,
            "--id", cid,
            "--triage",
            "--preview-dir", preview_dir,
            "--files", txt_p, svg_p, zip_p,
        )
        assert len(added["added"]) == 3
        triage_md = added["clue"]["triage_md"]
        assert "Elementi nascosti" in triage_md
        assert "segreto" in triage_md
        assert ".git/HEAD" in triage_md

        # 6. geo (all 5 modes + filters)
        g_search = run_cli("geo", "--harness", harness, "--mode", "search", "--query", "crapolla")
        assert g_search["total"] == 1
        g_anag = run_cli("geo", "--harness", harness, "--mode", "anagram", "--query", "bcemnooort")
        assert g_anag["results"][0]["name"] == "Monte Corbo"
        g_sub = run_cli("geo", "--harness", harness, "--mode", "subanagram", "--query", "montecorboxyz", "--category", "toponimo")
        assert any(r["name"] == "Monte Corbo" for r in g_sub["results"])
        g_pat = run_cli("geo", "--harness", harness, "--mode", "pattern", "--query", "^via.*$", "--length", "8")
        assert g_pat["results"][0]["name"] == "Via Lamma"
        g_near = run_cli("geo", "--harness", harness, "--mode", "near", "--query", "40.619,14.349", "--radius", "5000")
        assert g_near["total"] >= 2

        # 7. preview-image & tile-lookup
        tile_res = run_cli("tile-lookup", "--harness", harness, "--lat", "40.6194", "--lon", "14.3494", "--preview-dir", preview_dir)
        assert len(tile_res["tiles"]) == 1
        assert tile_res["tiles"][0]["exists"] is True
        assert tile_res["tiles"][0]["preview_rel"] == "data/caccia/preview/N18MontiLattarigeo_54.jpg"
        assert os.path.isfile(os.path.join(preview_dir, "N18MontiLattarigeo_54.jpg"))

        prev = run_cli("preview-image", "--src", os.path.join(harness, "materials", "geo", "cai", "tiles", "N18MontiLattarigeo_54.jpg"), "--preview-dir", preview_dir)
        assert prev["preview_rel"] == "data/caccia/preview/N18MontiLattarigeo_54.jpg"

        # 8. delete (soft trash)
        dres = run_cli("delete", "--harness", harness, "--id", cid)
        assert dres["active_id"] is None
        assert len(dres["clues"]) == 0
        assert os.path.isdir(os.path.join(harness, "indizi", ".trash"))

    print("test_cli.py: ALL PASSED")


if __name__ == "__main__":
    main()
