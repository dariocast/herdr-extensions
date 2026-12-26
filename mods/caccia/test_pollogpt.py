#!/usr/bin/env python3
"""PolloGPT import tests. A fake `claude` replays an event stream: no network, no MCP calls."""
import base64
import copy
import json
import os
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import pollogpt_import as pollo  # noqa: E402

CLI = os.path.join(HERE, "caccia-cli.py")
RAW = """INDIZIO 7: La Bambola
Fonti certe
Traccia:
Un, due, TRE  stella!
chi si muovE resta
Aiuto 1 (ore 10:30): Guarda in alto
VDR: Il titolo richiama [giallo: la bambola del primo gioco]. [rosso: Siamo a Meta.] [verde: Conto [tre] passi.]
Scritto dalla squadra
Nota: forse Via Lamma
Tavolo: [giallo: ipotesi del tavolo]
"""
PAYLOAD = {
    "version": 1, "number": 7, "title": "La Bambola",
    "traccia": "Un, due, TRE stella!\nchi si muovE resta",
    "aiuti": [{"text": "Guarda in alto", "at": "10:30"}],
    "note": [{"text": "forse Via Lamma"}],
    "allegati": [{"name": "foto.png", "descrizione": "Una torre"}, {"name": "clip.mp4", "descrizione": ""}],
}
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode()


def events(raw=RAW, payload=PAYLOAD, clue_error=False, status="connected"):
    def use(i, name, inp):
        return {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": i, "name": name, "input": inp}]}}

    def res(i, content, err=False):
        return {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": i, "content": content, "is_error": err}]}}

    return [
        {"type": "system", "subtype": "init", "mcp_servers": [{"name": "pollogpt", "status": status}]},
        use("a", pollo.TOOL_CLUE, {}), res("a", json.dumps({"result": raw}), clue_error),
        use("b", pollo.TOOL_FILE, {"nome": "foto.png"}),
        res("b", [{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": PNG}}]),
        {"type": "result", "is_error": False, "structured_output": payload},
    ]


def fails(fn, needle):
    try:
        fn()
    except pollo.ImportFailure as e:
        assert needle in str(e), f"{needle!r} not in {e}"
        return
    raise AssertionError(f"expected failure: {needle}")


def unit():
    load = lambda **k: pollo.validate(pollo.parse_events(events(**k)))
    rec = load()
    assert rec["vdr"] == ["la bambola del primo gioco", "Conto [tre] passi."], rec["vdr"]
    assert rec["calls"] == 2 and not rec["warnings"], rec["warnings"]

    fails(lambda: load(raw="Nessun indizio."), "nessun indizio in corso")
    fails(lambda: load(raw="Limite giornaliero raggiunto"), "Limite giornaliero")
    fails(lambda: load(raw="Il server non ha la tua sessione di Intersfacc"), "sessione")
    fails(lambda: load(clue_error=True), "PolloGPT:")
    fails(lambda: load(status="needs-auth"), "rifai il login")
    fails(lambda: load(payload={"version": 1}), "formato")
    fails(lambda: load(payload=None), "valido")
    # One changed capital letter is enough to refuse the clue.
    fails(lambda: load(payload={**PAYLOAD, "traccia": "Un, due, tre stella!"}), "non coincide")

    # A team opinion passed off as an official hint is skipped.
    bad = copy.deepcopy(PAYLOAD)
    bad["aiuti"].append({"text": "forse Via Lamma", "at": ""})
    rec2 = load(payload=bad)
    assert len(rec2["aiuti"]) == 1 and rec2["warnings"]

    # Unknown layout: no official hints or highlights are trusted.
    flat = load(raw=RAW.replace("Fonti certe", "Altro") + "riga di squadra\n" * 30)
    assert flat["aiuti"] == [] and flat["vdr"] == [] and flat["warnings"]

    # A solved clue is recognised, and the agents' blackboard is never stored.
    assert rec["solved"] is False
    done = load(raw=RAW.replace("La Bambola", "La Bambola (risolto)", 1)
                + "\n--- La lavagna degli agenti (opinabile) ---\n#1 idea altrui\n",
                payload={**PAYLOAD, "title": "La Bambola (risolto)"})
    assert done["solved"] is True and done["title"] == "La Bambola"
    assert "idea altrui" not in done["raw"] and "forse Via Lamma" in done["raw"]
    assert not pollo.is_solved(RAW + "riga (risolto)\n")

    clues = [{"id": "07-x", "number": 7, "title": "Altro"}, {"id": "02-b", "number": 2, "title": "la bambola"}]
    assert pollo.match_clue(rec, clues, "02-b") == {
        "kind": "active", "id": "02-b", "title": "la bambola", "number": 2, "needs_confirm": False}
    assert pollo.match_clue(rec, clues, "07-x")["kind"] == "other"
    assert pollo.match_clue(rec, clues[:1], "07-x")["needs_confirm"] is True
    assert pollo.match_clue(rec, [], None)["kind"] == "none"
    assert pollo.safe_name("../../etc/pass:wd") == "pass_wd"


def cli(env, *args, ok=True):
    p = subprocess.run([sys.executable, CLI, *args], capture_output=True, text=True, env=env, check=False)
    data = json.loads(p.stdout)
    assert data["ok"] is ok, (args, p.stdout, p.stderr)
    return data


def end_to_end():
    with tempfile.TemporaryDirectory() as tmp:
        h, staging = os.path.join(tmp, "h"), os.path.join(tmp, "staging")
        stream, fake = os.path.join(tmp, "stream"), os.path.join(tmp, "claude")
        os.makedirs(h)
        with open(fake, "w") as f:
            f.write(f'#!/bin/sh\ncat "{stream}"\n')
        os.chmod(fake, 0o755)
        env = {**os.environ, "CACCIA_CLAUDE_BIN": fake}

        def replay(**k):
            with open(stream, "w") as f:
                f.write("\n".join(json.dumps(e) for e in events(**k)))

        fetch = lambda **k: cli(env, "pollogpt-fetch", "--harness", h, "--staging-dir", staging, **k)
        apply = lambda staged, *a: cli(env, "pollogpt-apply", "--harness", h, "--staged", staged, *a)

        # Fetch alone (= operator cancels) creates nothing.
        replay()
        got = fetch()
        assert got["match"]["kind"] == "none"
        assert cli(env, "list", "--harness", h)["clues"] == []

        out = apply(got["staged"])
        clue, delta = out["clue"], out["delta"]
        assert clue["number"] == 7 and clue["title"] == "La Bambola"
        assert delta["allegati"] == ["foto.png"] and delta["non_letti"] == ["clip.mp4"]
        assert clue["files"] == ["pollogpt-foto.png"]
        assert "pollogpt-foto.png" in clue["triage_md"]
        with open(clue["indizio_path"], encoding="utf-8") as f:
            md = f.read()
        assert "TRE stella!" in md and "Conto [tre] passi." in md and "indizio-originale.md" in md
        assert "Siamo a Meta" not in md and "ipotesi del tavolo" not in md

        # Local edits survive; the second import adds nothing twice.
        cid = clue["id"]
        cli(env, "update", "--harness", h, "--id", cid, "--json", json.dumps({
            "body": "testo mio", "vdr": clue["vdr"] + "\n- riga mia",
            "human_hints": clue["human_hints"] + [{"text": "mio hint", "at": ""}]}))
        again = fetch()
        assert again["match"]["needs_confirm"] is False
        out = apply(again["staged"], "--id", cid)
        assert out["delta"] == {"body": True, "aiuti": [], "note": [], "vdr": [], "allegati": [], "non_letti": ["clip.mp4"]}
        assert len(out["clue"]["hints"]) == 1 and len(out["clue"]["human_hints"]) == 2
        assert "riga mia" in out["clue"]["vdr"] and out["clue"]["files"] == ["pollogpt-foto.png"]
        saved = [n for n in os.listdir(os.path.join(clue["dir"], "files", "pollogpt")) if n.startswith("testo-precedente")]
        assert len(saved) == 1

        # A refused import leaves the clue file untouched.
        cjson = os.path.join(clue["dir"], "clue.json")
        before = open(cjson).read()
        replay(raw="Limite giornaliero raggiunto")
        assert "Limite giornaliero" in fetch(ok=False)["error"]
        assert open(cjson).read() == before


if __name__ == "__main__":
    unit()
    end_to_end()
    print("test_pollogpt.py: ALL PASSED")
