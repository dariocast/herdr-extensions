#!/usr/bin/env python3
"""
Stateless CLI helper for the Herdr Caccia al Tesoro extension.
Uses Python 3 stdlib + local macOS/Homebrew tools (pdftotext, ffmpeg, exiftool, sips, osascript, pbpaste).
Every command outputs a single JSON object to stdout.
"""
import argparse
import base64
import binascii
from collections import Counter
from datetime import datetime, timezone
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import xml.etree.ElementTree as ET
import zipfile

sys.dont_write_bytecode = True  # no __pycache__ inside the watched mod folder
import pollogpt_import as pollo  # noqa: E402

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tiff", ".tif", ".heic"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac", ".aiff"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
TEXT_EXTS = {".txt", ".md", ".csv", ".json", ".xml", ".html", ".htm", ".py", ".js", ".ts", ".css", ".log", ".yaml", ".yml"}

NOISY_EXIF_KEYS = {
    "SourceFile", "ExifToolVersion", "FileName", "Directory", "FileSize",
    "FileModifyDate", "FileAccessDate", "FileInodeChangeDate", "FilePermissions",
    "FileType", "FileTypeExtension", "MIMEType",
}

INTERESTING_EXIF_KEYS = {
    "Author", "Creator", "Artist", "Copyright", "Comment", "UserComment",
    "ImageDescription", "Description", "Title", "Subject", "Keywords", "Software",
    "GPSLatitude", "GPSLongitude", "GPSPosition", "GPSAltitude", "CreateDate",
    "ModifyDate", "DateTimeOriginal", "Producer", "XPComment", "XPAuthor",
}

PREVIEW_CACHE_MAX = 40


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def out_json(obj: dict, exit_code: int = 0) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.exit(exit_code)


def fail(msg: str, exit_code: int = 1) -> None:
    out_json({"ok": False, "error": msg}, exit_code=exit_code)


def run_cmd(cmd: list[str], timeout: int = 20) -> tuple[int, str, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except FileNotFoundError:
        return 127, "", f"command not found: {cmd[0]}"
    except subprocess.TimeoutExpired:
        return 124, "", f"timeout running {cmd[0]}"
    except Exception as e:
        return 1, "", str(e)


def slugify(text: str, max_len: int = 40) -> str:
    s = unicodedata.normalize("NFD", text or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.lower()).strip("-")
    s = s[:max_len].strip("-")
    return s or "indizio"


def normalize_geo(s: str) -> str:
    if not s:
        return ""
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]", "", s.lower())


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def format_bytes(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def stage_preview(src_path: str, preview_dir: str | None, preferred_name: str | None = None) -> tuple[str | None, str | None]:
    if not preview_dir or not src_path or not os.path.isfile(src_path):
        return None, None
    os.makedirs(preview_dir, exist_ok=True)
    raw_name = preferred_name or os.path.basename(src_path)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", raw_name)
    dst_path = os.path.join(preview_dir, safe_name)

    try:
        src_st = os.stat(src_path)
        need_copy = True
        if os.path.isfile(dst_path):
            dst_st = os.stat(dst_path)
            if dst_st.st_size == src_st.st_size and int(dst_st.st_mtime) >= int(src_st.st_mtime):
                need_copy = False
        if need_copy:
            shutil.copy2(src_path, dst_path)
            # Prune cache to newest PREVIEW_CACHE_MAX files
            entries = []
            for name in os.listdir(preview_dir):
                p = os.path.join(preview_dir, name)
                if os.path.isfile(p):
                    entries.append((os.path.getmtime(p), p))
            if len(entries) > PREVIEW_CACHE_MAX:
                entries.sort(key=lambda x: x[0], reverse=True)
                for _, old_p in entries[PREVIEW_CACHE_MAX:]:
                    try:
                        os.remove(old_p)
                    except OSError:
                        pass
        return dst_path, safe_name
    except OSError:
        return None, None


def indizi_root(harness: str) -> str:
    return os.path.join(harness, "indizi")


def index_path(harness: str) -> str:
    return os.path.join(indizi_root(harness), "index.json")


def clue_dir(harness: str, clue_id: str) -> str:
    if not clue_id or "/" in clue_id or "\\" in clue_id or clue_id.startswith("."):
        fail(f"ID indizio non valido: {clue_id}")
    return os.path.join(indizi_root(harness), clue_id)


def load_index(harness: str) -> dict:
    root = indizi_root(harness)
    os.makedirs(root, exist_ok=True)
    idx_p = index_path(harness)
    idx = {"active_id": None, "clues": []}
    if os.path.isfile(idx_p):
        try:
            with open(idx_p, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    idx = loaded
        except Exception:
            pass

    # Reconcile with subdirectories containing clue.json (ignoring .trash)
    found = {}
    for entry in os.listdir(root):
        if entry.startswith("."):
            continue
        cpath = os.path.join(root, entry, "clue.json")
        if os.path.isfile(cpath):
            try:
                with open(cpath, "r", encoding="utf-8") as f:
                    meta = json.load(f)
                found[entry] = {
                    "id": meta.get("id", entry),
                    "number": int(meta.get("number", 0) or 0),
                    "title": meta.get("title", entry),
                    "status": meta.get("status", "active"),
                    "updated_at": meta.get("updated_at", ""),
                }
            except Exception:
                pass

    clues = sorted(found.values(), key=lambda c: (-c["number"], c["id"]))
    active_id = idx.get("active_id")
    if active_id not in found:
        active_id = clues[0]["id"] if clues else None

    result = {"active_id": active_id, "clues": clues}
    save_index(harness, result)
    return result


def save_index(harness: str, data: dict) -> None:
    os.makedirs(indizi_root(harness), exist_ok=True)
    with open(index_path(harness), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def render_indizio_md(harness: str, meta: dict) -> str:
    cid = meta["id"]
    num = int(meta.get("number", 0) or 0)
    title = meta.get("title", cid)
    status = meta.get("status", "active")
    solution = (meta.get("solution") or "").strip()
    body = (meta.get("body") or "").strip()
    hints = meta.get("hints") or []
    human_hints = meta.get("human_hints") or []
    vdr = (meta.get("vdr") or "").strip()
    feedback = meta.get("feedback") or []
    files = meta.get("files") or []

    if not vdr and feedback:
        vdr = "\n".join(
            f"- [{fb.get('kind', 'nota').upper()}] {fb.get('text', '').strip()}"
            for fb in feedback
            if (fb.get("text") or "").strip()
        )

    lines = [
        f"# INDIZIO #{num:02d}: {title}",
        "",
        f"- **ID:** `{cid}`",
        f"- **Stato:** `{status}`" + (f" — **Soluzione:** {solution}" if solution else ""),
        f"- **Cartella:** `indizi/{cid}/`",
        "",
        "## Testo Grezzo dell'Indizio",
        "",
        body if body else "_(Nessun testo inserito — controlla eventuali allegati in `files/`.)_",
        "",
        "## Allegati (`files/`)",
        "",
    ]
    if files:
        for fn in files:
            lines.append(f"- `indizi/{cid}/files/{fn}`")
    else:
        lines.append("_(Nessun file allegato)_")
    if os.path.isdir(os.path.join(clue_dir(harness, cid), "files", "pollogpt")):
        lines.extend([
            "",
            f"Import PolloGPT: originale integrale in `indizi/{cid}/files/pollogpt/indizio-originale.md`, "
            "allegati letti nella stessa cartella.",
        ])

    lines.extend(["", "## [VALIDATO DAL COMITATO] — V.D.R. (Ground Truth Immutabile)", ""])
    if vdr:
        lines.append(vdr)
    else:
        lines.append("_(Nessuna parte validata o certa inserita finora)_")

    lines.extend(["", "## Aiuti Ufficiali del Comitato", ""])
    if hints:
        for i, h in enumerate(hints, 1):
            label = h.get("kind") or f"Aiuto {i}"
            txt = (h.get("text") or "").strip()
            ts = h.get("at") or ""
            lines.append(f"- **{label}** ({ts}): {txt}")
    else:
        lines.append("_(Nessun aiuto ufficiale ricevuto finora)_")

    lines.extend(["", "## Hint & Spunti Umani (da esplorare e verificare)", ""])
    if human_hints:
        for i, hh in enumerate(human_hints, 1):
            txt = (hh.get("text") or "").strip()
            ts = hh.get("at") or ""
            lines.append(f"- **Hint #{i}** ({ts}): {txt}")
    else:
        lines.append("_(Nessuno spunto umano inserito finora)_")

    lines.extend([
        "",
        "## Riferimenti Operativi",
        "",
        f"- Analisi tecnica automatica: `indizi/{cid}/triage.md`",
        f"- Scratchpad condiviso (umano ↔ IA): `indizi/{cid}/notes.md`",
        "- Protocollo operativo e query geo: `AGENTS.md` e `materials/geo/query_geo.py`",
        "",
    ])
    return "\n".join(lines)


def write_indizio_md(harness: str, meta: dict) -> None:
    cdir = clue_dir(harness, meta["id"])
    with open(os.path.join(cdir, "indizio.md"), "w", encoding="utf-8") as f:
        f.write(render_indizio_md(harness, meta))


def scan_clue_files(cdir: str) -> tuple[list[str], list[dict]]:
    fdir = os.path.join(cdir, "files")
    os.makedirs(fdir, exist_ok=True)
    tdir = os.path.join(fdir, "triage")
    os.makedirs(tdir, exist_ok=True)
    names = []
    details = []
    for name in sorted(os.listdir(fdir)):
        if name == "triage" or name.startswith("."):
            continue
        ap = os.path.join(fdir, name)
        if os.path.isfile(ap):
            ext = os.path.splitext(name)[1].lower()
            size = os.path.getsize(ap)
            names.append(name)
            details.append({
                "name": name,
                "ext": ext,
                "size": size,
                "size_human": format_bytes(size),
                "abs_path": ap,
                "is_image": ext in IMAGE_EXTS,
                "is_audio": ext in AUDIO_EXTS,
                "is_video": ext in VIDEO_EXTS,
                "is_pdf": ext == ".pdf",
                "is_svg": ext == ".svg",
                "is_zip": ext == ".zip",
            })
    return names, details


def build_clue_detail(harness: str, cid: str, preview_dir: str | None = None) -> dict:
    cdir = clue_dir(harness, cid)
    cjson = os.path.join(cdir, "clue.json")
    if not os.path.isfile(cjson):
        fail(f"Indizio non trovato: {cid}")
    with open(cjson, "r", encoding="utf-8") as f:
        meta = json.load(f)

    if "human_hints" not in meta:
        meta["human_hints"] = []
    if not meta.get("vdr"):
        if meta.get("feedback"):
            meta["vdr"] = "\n".join(
                f"[{fb.get('kind', 'nota').upper()}] {fb.get('text', '').strip()}"
                for fb in meta["feedback"]
                if (fb.get("text") or "").strip()
            )
        else:
            meta["vdr"] = ""

    names, details = scan_clue_files(cdir)
    if meta.get("files") != names:
        meta["files"] = names
        with open(cjson, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)
        write_indizio_md(harness, meta)

    for d in details:
        if d["is_image"] and preview_dir:
            _, pfile = stage_preview(d["abs_path"], preview_dir, f"{cid}__{d['name']}")
            if pfile:
                d["preview_filename"] = pfile
                d["preview_rel"] = f"data/caccia/preview/{pfile}"

    tdir = os.path.join(cdir, "files", "triage")
    artifacts = []
    if os.path.isdir(tdir):
        for name in sorted(os.listdir(tdir)):
            ap = os.path.join(tdir, name)
            if not os.path.isfile(ap):
                continue
            ext = os.path.splitext(name)[1].lower()
            art = {
                "name": name,
                "abs_path": ap,
                "kind": "spectrogram" if name.endswith("_spectrogram.png") else "reverse_audio" if name.endswith("_reverse.wav") else "text" if ext == ".txt" else "other",
                "is_image": ext in IMAGE_EXTS,
            }
            if art["is_image"] and preview_dir:
                _, pfile = stage_preview(ap, preview_dir, f"{cid}__triage__{name}")
                if pfile:
                    art["preview_filename"] = pfile
                    art["preview_rel"] = f"data/caccia/preview/{pfile}"
            artifacts.append(art)

    notes = ""
    notes_p = os.path.join(cdir, "notes.md")
    if os.path.isfile(notes_p):
        with open(notes_p, "r", encoding="utf-8") as f:
            notes = f.read()

    triage_md = ""
    triage_p = os.path.join(cdir, "triage.md")
    if os.path.isfile(triage_p):
        with open(triage_p, "r", encoding="utf-8") as f:
            triage_md = f.read()

    return {
        **meta,
        "dir": cdir,
        "rel_dir": f"indizi/{cid}",
        "notes_path": notes_p,
        "indizio_path": os.path.join(cdir, "indizio.md"),
        "triage_path": triage_p,
        "notes": notes,
        "triage_md": triage_md,
        "files_detail": details,
        "triage_artifacts": artifacts,
    }


def analyze_text_block(title: str, body: str) -> tuple[list[str], list[str]]:
    md = ["## Analisi Testo", ""]
    bullets = []
    combined = (title + "\n" + body).strip()
    if not combined:
        md.append("_(Nessun testo da analizzare)_")
        return md, bullets

    lines = [l for l in body.splitlines() if l.strip()] if body else []
    words = re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ0-9']+", body or "")
    alpha_body = re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ]", body or "")

    md.append(f"- **Titolo:** `{title}` ({len(title)} car., {len(re.findall(r'[A-Za-zÀ-ÖØ-öø-ÿ]+', title))} parole)")
    md.append(f"- **Corpo:** {len(body)} caratteri, {len(alpha_body)} lettere, {len(words)} parole, {len(lines)} righe non vuote")

    if body:
        all_upper = "".join(c for c in body if c.isupper())
        if all_upper and len(all_upper) <= 120:
            md.append(f"- **Tutte le maiuscole:** `{all_upper}`")
            bullets.append(f"Maiuscole: {all_upper[:40]}")

        internal_upper = []
        for w in re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ]+", body):
            for ch in w[1:]:
                if ch.isupper():
                    internal_upper.append(ch)
        if internal_upper:
            iu = "".join(internal_upper)
            md.append(f"- **Maiuscole interne alle parole:** `{iu}`")
            bullets.append(f"Maiuscole interne: {iu[:40]}")

        if len(lines) >= 2:
            firsts = "".join(re.sub(r"^[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+", "", l)[:1] for l in lines)
            lasts = "".join(re.sub(r"[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+$", "", l)[-1:] for l in lines)
            md.append(f"- **Acrostico righe (prime lettere):** `{firsts}`")
            md.append(f"- **Ultime lettere righe:** `{lasts}`")
            bullets.append(f"Acrostico righe: {firsts[:30]}")

        if 2 <= len(words) <= 40:
            wfirsts = "".join(w[0] for w in words)
            wlens = " ".join(str(len(re.sub(r'[^A-Za-zÀ-ÖØ-öø-ÿ0-9]', '', w))) for w in words)
            md.append(f"- **Iniziali parole:** `{wfirsts}`")
            md.append(f"- **Lunghezze parole:** `{wlens}`")

        # Regex pattern detections
        hex_colors = re.findall(r"#[0-9a-fA-F]{6}\b", combined)
        if hex_colors:
            md.append(f"- **Codici HEX trovati:** `{', '.join(hex_colors[:16])}`")
            ascii_try = try_hex_ascii("".join(h[1:] for h in hex_colors))
            if ascii_try:
                md.append(f"  - Decodifica ASCII dai HEX: `{ascii_try}`")
            bullets.append(f"Trovati {len(hex_colors)} codici HEX")

        b64_cands = [m for m in re.findall(r"\b[A-Za-z0-9+/]{8,}={0,2}\b", combined) if any(c.isdigit() or c in "+/=" for c in m) or (any(c.isupper() for c in m) and any(c.islower() for c in m))]
        if b64_cands:
            decoded_hits = []
            for cand in b64_cands[:6]:
                dec = try_b64_text(cand)
                if dec:
                    decoded_hits.append(f"`{cand}` → `{dec}`")
                else:
                    decoded_hits.append(f"`{cand}`")
            md.append(f"- **Possibili Base64:** {'; '.join(decoded_hits)}")
            bullets.append(f"Possibile Base64 rilevato")

        bin_runs = re.findall(r"\b[01]{5,}\b", combined)
        if bin_runs:
            md.append(f"- **Sequenze binarie:** `{', '.join(bin_runs[:12])}`")
            bullets.append("Sequenze binarie rilevate")

        morse_runs = re.findall(r"(?:[.\-·–]{1,6}(?:\s+|$)){3,}", combined)
        if morse_runs:
            md.append(f"- **Possibile Codice Morse rilevato** ({len(morse_runs)} blocchi)")
            bullets.append("Possibile Morse rilevato")

        coords = re.findall(r"\b40\.\d{3,}[,\s]+14\.\d{3,}\b", combined)
        if coords:
            md.append(f"- **Coordinate geografiche rilevate:** `{', '.join(coords)}`")
            bullets.append(f"Coordinate: {coords[0]}")

    md.append("")
    return md, bullets


def try_hex_ascii(hex_str: str) -> str | None:
    clean = re.sub(r"[^0-9a-fA-F]", "", hex_str)
    if len(clean) < 4 or len(clean) % 2 != 0:
        return None
    try:
        raw = bytes.fromhex(clean)
        txt = raw.decode("utf-8", errors="strict")
        if all(32 <= ord(c) < 127 or c in "\n\t" or ord(c) > 160 for c in txt):
            return txt
    except Exception:
        return None
    return None


def try_b64_text(s: str) -> str | None:
    try:
        pad = s + "=" * ((4 - len(s) % 4) % 4)
        raw = base64.b64decode(pad, validate=True)
        txt = raw.decode("utf-8", errors="strict")
        if len(txt) >= 2 and sum(1 for c in txt if c.isprintable() or c in "\n\t") / len(txt) >= 0.9:
            return txt
    except (binascii.Error, UnicodeDecodeError, ValueError):
        return None
    return None


def inspect_exif(ap: str) -> dict:
    rc, out, _ = run_cmd(["exiftool", "-j", "-n", ap], timeout=15)
    if rc != 0 or not out.strip():
        return {}
    try:
        arr = json.loads(out)
        if arr and isinstance(arr, list):
            return arr[0]
    except Exception:
        pass
    return {}


def inspect_image_palette(ap: str) -> list[tuple[str, int]]:
    # Scale to 48x48 raw rgb24 using ffmpeg (since PIL is not installed)
    try:
        p = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", ap, "-vf", "scale=48:48", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            capture_output=True,
            timeout=15,
        )
        if p.returncode != 0 or not p.stdout:
            return []
        data = p.stdout
        cnt = Counter()
        for i in range(0, len(data) - 2, 3):
            hx = f"#{data[i]:02X}{data[i+1]:02X}{data[i+2]:02X}"
            cnt[hx] += 1
        return cnt.most_common(8)
    except Exception:
        return []


def run_triage_on_clue(harness: str, cid: str, preview_dir: str | None = None) -> dict:
    cdir = clue_dir(harness, cid)
    cjson = os.path.join(cdir, "clue.json")
    if not os.path.isfile(cjson):
        fail(f"Indizio non trovato: {cid}")
    with open(cjson, "r", encoding="utf-8") as f:
        meta = json.load(f)

    if "human_hints" not in meta:
        meta["human_hints"] = []
    if not meta.get("vdr"):
        if meta.get("feedback"):
            meta["vdr"] = "\n".join(
                f"[{fb.get('kind', 'nota').upper()}] {fb.get('text', '').strip()}"
                for fb in meta["feedback"]
                if (fb.get("text") or "").strip()
            )
        else:
            meta["vdr"] = ""

    _, files_detail = scan_clue_files(cdir)
    tdir = os.path.join(cdir, "files", "triage")
    os.makedirs(tdir, exist_ok=True)

    md_lines = [
        f"# Triage Automatico — #{int(meta.get('number', 0)):02d} {meta.get('title', cid)}",
        f"_Generato il {now_iso()}_",
        "",
    ]
    bullets = []

    text_md, text_bullets = analyze_text_block(meta.get("title", ""), meta.get("body", ""))
    md_lines.extend(text_md)
    bullets.extend(text_bullets)

    md_lines.extend(["## Analisi Allegati", ""])
    if not files_detail:
        md_lines.append("_(Nessun file in `files/`)_")
    else:
        for fd in files_detail:
            ap = fd["abs_path"]
            name = fd["name"]
            ext = fd["ext"]
            stem = os.path.splitext(name)[0]
            _, ftype, _ = run_cmd(["file", "-b", ap], timeout=10)
            ftype = ftype.strip() or "sconosciuto"

            md_lines.append(f"### `{name}` ({fd['size_human']})")
            md_lines.append(f"- **Tipo (`file`):** {ftype}")

            # Metadata (exiftool)
            exif = inspect_exif(ap)
            if exif:
                interesting = []
                extra = []
                for k, v in exif.items():
                    if k in NOISY_EXIF_KEYS:
                        continue
                    sv = str(v)
                    if len(sv) > 200:
                        sv = sv[:200] + "…"
                    if k in INTERESTING_EXIF_KEYS or "comment" in k.lower() or "gps" in k.lower() or "author" in k.lower():
                        interesting.append(f"`{k}`={sv}")
                    else:
                        extra.append(f"`{k}`={sv}")
                if interesting:
                    md_lines.append(f"- **Metadati notevoli:** {', '.join(interesting)}")
                    bullets.append(f"{name}: metadati {', '.join(interesting[:2])}")
                elif extra:
                    md_lines.append(f"- **Metadati principali:** {', '.join(extra[:8])}")

            # Images
            if fd["is_image"]:
                rc_s, s_out, _ = run_cmd(["sips", "-g", "pixelWidth", "-g", "pixelHeight", ap], timeout=10)
                if rc_s == 0:
                    dims = re.findall(r"(pixelWidth|pixelHeight):\s*(\d+)", s_out)
                    if dims:
                        dmap = dict(dims)
                        md_lines.append(f"- **Dimensioni:** {dmap.get('pixelWidth', '?')}×{dmap.get('pixelHeight', '?')} px")
                palette = inspect_image_palette(ap)
                if palette:
                    pal_str = ", ".join(f"`{hx}` ({cnt})" for hx, cnt in palette)
                    md_lines.append(f"- **Colori dominanti (campionati 48×48):** {pal_str}")
                    hx_ascii = try_hex_ascii("".join(hx[1:] for hx, _ in palette[:6]))
                    if hx_ascii:
                        md_lines.append(f"  - Possibile ASCII nei colori dominanti: `{hx_ascii}`")
                # Check embedded printable ASCII strings near tail or comments
                rc_st, st_out, _ = run_cmd(["strings", "-n", "8", ap], timeout=10)
                if rc_st == 0 and st_out.strip():
                    lines_st = [l.strip() for l in st_out.splitlines() if l.strip()]
                    interesting_st = [l for l in lines_st if any(kw in l.lower() for kw in ("http", "via ", "sorrento", "meta", "piano", "massa", "vico", "amalfi", "positano", "flag", "pass", "comment", "author")) or len(lines_st) <= 15]
                    if interesting_st:
                        md_lines.append(f"- **Stringhe leggibili notevoli (`strings`):** `{' | '.join(interesting_st[:6])}`")

            # PDF
            elif fd["is_pdf"]:
                rc_p, p_out, _ = run_cmd(["pdftotext", "-layout", "-nopgbrk", ap, "-"], timeout=20)
                if rc_p == 0:
                    txt = p_out.strip()
                    md_lines.append(f"- **Testo estratto (`pdftotext`):** {len(txt)} caratteri")
                    if txt:
                        if len(txt) > 1500:
                            out_txt = os.path.join(tdir, f"{stem}_pdf.txt")
                            with open(out_txt, "w", encoding="utf-8") as tf:
                                tf.write(txt)
                            md_lines.append(f"  - Salvato completo in `files/triage/{stem}_pdf.txt`")
                        preview_txt = txt[:600].replace("\n", " ↵ ")
                        md_lines.append(f"  - Anteprima: `{preview_txt}`")
                        bullets.append(f"{name}: PDF con {len(txt)} car. di testo")
                    else:
                        bullets.append(f"{name}: PDF senza testo selezionabile (probabile scansione/vettori)")
                try:
                    with open(ap, "rb") as pf:
                        raw_pdf = pf.read()
                    flags = []
                    if b"/OCG" in raw_pdf or b"/OCProperties" in raw_pdf:
                        flags.append("Livelli /OCG presenti")
                    if b"1 1 1 rg" in raw_pdf or b"1 1 1 RG" in raw_pdf or b" 1 g\n" in raw_pdf:
                        flags.append("Possibile testo/colore bianco (`1 1 1 rg`)")
                    if b"/URI" in raw_pdf:
                        uris = re.findall(rb"/URI\s*\(([^)]+)\)", raw_pdf)
                        if uris:
                            flags.append("URI: " + ", ".join(u.decode("utf-8", "replace") for u in uris[:5]))
                    if b"/Annot" in raw_pdf:
                        flags.append("Annotazioni/commenti `/Annot`")
                    if flags:
                        md_lines.append(f"- **Ispezione interna PDF:** {'; '.join(flags)}")
                        bullets.append(f"{name}: " + "; ".join(flags))
                except OSError:
                    pass

            # SVG
            elif fd["is_svg"]:
                try:
                    with open(ap, "r", encoding="utf-8", errors="replace") as sf:
                        svg_raw = sf.read()
                    comments = re.findall(r"<!--(.*?)-->", svg_raw, flags=re.S)
                    hexes = list(dict.fromkeys(re.findall(r"#[0-9a-fA-F]{6}\b", svg_raw)))
                    root = ET.fromstring(svg_raw)
                    texts = []
                    hidden = []
                    groups = []
                    for elem in root.iter():
                        tag = elem.tag.split("}")[-1]
                        eid = elem.attrib.get("id")
                        style = (elem.attrib.get("style") or "") + " " + (elem.attrib.get("display") or "") + " " + (elem.attrib.get("visibility") or "") + " " + (elem.attrib.get("opacity") or "")
                        if tag == "g" and eid:
                            groups.append(eid)
                        if "none" in style.lower() or "hidden" in style.lower() or re.search(r"opacity\s*[:=]\s*0(?:\.0+)?\b", style):
                            hidden.append(f"<{tag} id={eid or '?'}>")
                        if tag in ("text", "tspan"):
                            tval = "".join(elem.itertext()).strip()
                            if tval:
                                texts.append(tval)
                    if groups:
                        md_lines.append(f"- **Gruppi/Layer `<g id>`:** `{', '.join(groups[:20])}`")
                    if texts:
                        md_lines.append(f"- **Testo SVG:** `{' | '.join(texts[:15])}`")
                        bullets.append(f"{name}: testo SVG ({len(texts)} nodi)")
                    if hidden:
                        md_lines.append(f"- **ATTENZIONE Elementi nascosti:** `{', '.join(hidden[:10])}`")
                        bullets.append(f"{name}: {len(hidden)} elementi SVG nascosti!")
                    if comments:
                        cstr = " | ".join(c.strip()[:120] for c in comments if c.strip())
                        if cstr:
                            md_lines.append(f"- **Commenti XML:** `{cstr}`")
                            bullets.append(f"{name}: commenti XML trovati")
                    if hexes:
                        md_lines.append(f"- **Colori HEX SVG:** `{', '.join(hexes[:16])}`")
                        hx_ascii = try_hex_ascii("".join(h[1:] for h in hexes))
                        if hx_ascii:
                            md_lines.append(f"  - Decodifica ASCII HEX: `{hx_ascii}`")
                except Exception as e:
                    md_lines.append(f"- **Errore parsing SVG:** {e}")

            # Audio
            elif fd["is_audio"]:
                rc_fp, fp_out, _ = run_cmd(["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", ap], timeout=15)
                if rc_fp == 0 and fp_out.strip():
                    try:
                        info = json.loads(fp_out)
                        fmt = info.get("format") or {}
                        dur = float(fmt.get("duration", 0) or 0)
                        tags = fmt.get("tags") or {}
                        md_lines.append(f"- **Durata:** {dur:.2f}s · Format: {fmt.get('format_name', '?')}")
                        if tags:
                            md_lines.append(f"- **Tag audio:** `{json.dumps(tags, ensure_ascii=False)}`")
                    except Exception:
                        pass
                spec_path = os.path.join(tdir, f"{stem}_spectrogram.png")
                rc_sp, _, sp_err = run_cmd(["ffmpeg", "-y", "-v", "error", "-i", ap, "-lavfi", "showspectrumpic=s=1024x512:legend=1", spec_path], timeout=30)
                if rc_sp == 0 and os.path.isfile(spec_path):
                    md_lines.append(f"- **Spettrogramma generato:** `files/triage/{stem}_spectrogram.png`")
                    bullets.append(f"{name}: spettrogramma generato")
                    if preview_dir:
                        stage_preview(spec_path, preview_dir, f"{cid}__triage__{stem}_spectrogram.png")
                else:
                    md_lines.append(f"- **Spettrogramma non generato:** {sp_err.strip()}")
                rev_path = os.path.join(tdir, f"{stem}_reverse.wav")
                rc_rv, _, _ = run_cmd(["ffmpeg", "-y", "-v", "error", "-i", ap, "-af", "areverse", rev_path], timeout=30)
                if rc_rv == 0 and os.path.isfile(rev_path):
                    md_lines.append(f"- **Traccia invertita (reverse):** `files/triage/{stem}_reverse.wav`")

            # Video
            elif fd["is_video"]:
                rc_fp, fp_out, _ = run_cmd(["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", ap], timeout=15)
                if rc_fp == 0 and fp_out.strip():
                    try:
                        info = json.loads(fp_out)
                        streams = info.get("streams") or []
                        has_audio = any(s.get("codec_type") == "audio" for s in streams)
                        v_streams = [s for s in streams if s.get("codec_type") == "video"]
                        fmt = info.get("format") or {}
                        dur = float(fmt.get("duration", 0) or 0)
                        dims = f"{v_streams[0].get('width')}x{v_streams[0].get('height')}" if v_streams else "?"
                        md_lines.append(f"- **Video:** {dur:.2f}s, {dims}, audio={'SI' if has_audio else 'NO (MUTO!)'}")
                        if not has_audio:
                            md_lines.append("  - **Nota AGENTS.md:** Video senza audio → descrivere azioni scena per scena come Rebus / controllare luci Morse.")
                            bullets.append(f"{name}: VIDEO MUTO (Rebus/Morse)")
                    except Exception:
                        pass

            # ZIP
            elif fd["is_zip"]:
                try:
                    with zipfile.ZipFile(ap, "r") as zf:
                        names_in = zf.namelist()
                    dotfiles = [n for n in names_in if os.path.basename(n).startswith(".") or "/." in n]
                    md_lines.append(f"- **Contenuto ZIP ({len(names_in)} voci):** `{'`, `'.join(names_in[:25])}`")
                    if dotfiles:
                        md_lines.append(f"- **ATTENZIONE File/cartelle nascoste:** `{'`, `'.join(dotfiles[:15])}`")
                        bullets.append(f"{name}: ZIP con file nascosti ({dotfiles[0]})")
                    else:
                        bullets.append(f"{name}: ZIP ({len(names_in)} file)")
                except Exception as e:
                    md_lines.append(f"- **Errore lettura ZIP:** {e}")

            # Plain text
            elif ext in TEXT_EXTS or "text" in ftype.lower():
                try:
                    with open(ap, "r", encoding="utf-8", errors="replace") as tf:
                        content = tf.read(20000)
                    t_lines, t_b = analyze_text_block(name, content)
                    md_lines.extend(t_lines)
                    bullets.extend(t_b)
                except OSError:
                    pass

            md_lines.append("")

    triage_md = "\n".join(md_lines)
    with open(os.path.join(cdir, "triage.md"), "w", encoding="utf-8") as f:
        f.write(triage_md)

    clue = build_clue_detail(harness, cid, preview_dir)
    return {
        "ok": True,
        "triage_md": triage_md,
        "summary_bullets": bullets,
        "clue": clue,
    }


def cmd_init(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    if not os.path.isdir(h):
        fail(f"Cartella caccia-harness non trovata: {h}")

    has_agents = os.path.isfile(os.path.join(h, "AGENTS.md"))
    catalog_p = os.path.join(h, "materials", "geo", "places_catalog.jsonl")
    tiles_idx_p = os.path.join(h, "materials", "geo", "cai", "tiles_index.json")
    tiles_dir = os.path.join(h, "materials", "geo", "cai", "tiles")
    tile_count = 0
    if os.path.isdir(tiles_dir):
        tile_count = sum(1 for n in os.listdir(tiles_dir) if n.lower().endswith(".jpg"))

    os.makedirs(indizi_root(h), exist_ok=True)
    # Best-effort add indizi/ to .gitignore without failing if read-only
    gi = os.path.join(h, ".gitignore")
    try:
        existing = ""
        if os.path.isfile(gi):
            with open(gi, "r", encoding="utf-8") as f:
                existing = f.read()
        lines = [l.strip() for l in existing.splitlines()]
        if "indizi/" not in lines and "indizi" not in lines:
            with open(gi, "a", encoding="utf-8") as f:
                if existing and not existing.endswith("\n"):
                    f.write("\n")
                f.write("indizi/\n")
    except OSError:
        pass

    idx = load_index(h)
    out_json({
        "ok": True,
        "harness": h,
        "has_agents_md": has_agents,
        "has_catalog": os.path.isfile(catalog_p),
        "has_tiles_index": os.path.isfile(tiles_idx_p),
        "has_tiles": tile_count > 0,
        "tile_count": tile_count,
        "active_id": idx["active_id"],
        "clues": idx["clues"],
    })


def cmd_list(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    idx = load_index(h)
    out_json({"ok": True, **idx})


def create_clue(h: str, title: str, body: str = "", number: int | None = None) -> str:
    idx = load_index(h)
    title = (title or "").strip() or "Nuovo indizio"
    max_num = max([c["number"] for c in idx["clues"]], default=0)
    num = number if number is not None else max_num + 1
    base_id = f"{num:02d}-{slugify(title)}"
    cid = base_id
    suffix = 2
    while os.path.exists(os.path.join(indizi_root(h), cid)):
        cid = f"{base_id}-{suffix}"
        suffix += 1

    cdir = clue_dir(h, cid)
    os.makedirs(os.path.join(cdir, "files", "triage"), exist_ok=True)
    ts = now_iso()
    meta = {
        "id": cid,
        "number": num,
        "title": title,
        "body": body or "",
        "status": "active",
        "solution": "",
        "created_at": ts,
        "updated_at": ts,
        "hints": [],
        "human_hints": [],
        "vdr": "",
        "feedback": [],
        "files": [],
        "agents": [],
    }
    with open(os.path.join(cdir, "clue.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    write_indizio_md(h, meta)

    notes_template = (
        f"# Appunti — #{num:02d} {title}\n\n"
        "## [VALIDATO DAL COMITATO]\n\n"
        "## [IPOTESI]\n\n"
        "## [SCARTATO]\n\n"
    )
    with open(os.path.join(cdir, "notes.md"), "w", encoding="utf-8") as f:
        f.write(notes_template)

    idx["active_id"] = cid
    save_index(h, idx)
    load_index(h)
    return cid


def cmd_create(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cid = create_clue(h, args.title, args.body, args.number)
    if (args.body or "").strip():
        run_triage_on_clue(h, cid, args.preview_dir)

    clue = build_clue_detail(h, cid, args.preview_dir)
    out_json({"ok": True, "clue": clue})


def cmd_pollogpt_fetch(args):
    """Reads the current clue via headless Claude and stages it. Never touches local clues."""
    h = os.path.abspath(os.path.expanduser(args.harness))
    idx = load_index(h)
    active = next((c for c in idx["clues"] if c["id"] == idx["active_id"]), None)
    known = pollo.imported_files(clue_dir(h, active["id"])) if active else []
    staging = os.path.abspath(os.path.expanduser(args.staging_dir))
    os.makedirs(staging, exist_ok=True)
    prompt = pollo.build_prompt(active["title"] if active else "", known)
    rec = pollo.validate(pollo.parse_events(pollo.run_claude(prompt, staging)))
    path = os.path.join(staging, "import.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rec, f, ensure_ascii=False)
    out_json({
        "ok": True,
        "staged": path,
        "number": rec["number"],
        "title": rec["title"],
        "calls": rec["calls"],
        "match": pollo.match_clue(rec, idx["clues"], idx["active_id"]),
    })


def cmd_pollogpt_apply(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    with open(args.staged, "r", encoding="utf-8") as f:
        rec = json.load(f)
    if rec.get("version") != pollo.PAYLOAD_VERSION:
        fail("Import preparato non valido: ripeti l'importazione.")
    if args.id:
        cid = args.id
        if not os.path.isfile(os.path.join(clue_dir(h, cid), "clue.json")):
            fail(f"Indizio non trovato: {cid}")
    else:
        cid = create_clue(h, rec["title"], number=rec["number"])
    # build_clue_detail also migrates legacy feedback into vdr
    legacy_vdr = build_clue_detail(h, cid)["vdr"]
    cdir = clue_dir(h, cid)
    cjson = os.path.join(cdir, "clue.json")
    with open(cjson, "r", encoding="utf-8") as f:
        meta = json.load(f)
    meta["vdr"] = legacy_vdr
    old_body = meta.get("body") or ""

    files = pollo.write_attachments(cdir, rec)
    delta = {**pollo.merge_meta(meta, rec, now_iso()), **files}
    if delta["body"] and old_body.strip():
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        with open(os.path.join(cdir, "files", "pollogpt", f"testo-precedente-{stamp}.md"), "w", encoding="utf-8") as f:
            f.write(old_body)
    meta["updated_at"] = now_iso()
    with open(cjson, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    run_triage_on_clue(h, cid, args.preview_dir)
    clue = build_clue_detail(h, cid, args.preview_dir)
    with open(cjson, "r", encoding="utf-8") as f:
        write_indizio_md(h, json.load(f))
    idx = load_index(h)
    idx["active_id"] = cid
    save_index(h, idx)
    os.remove(args.staged)
    out_json({"ok": True, "clue": clue, "delta": delta, "warnings": rec["warnings"], "calls": rec["calls"],
              "solved": bool(rec.get("solved"))})


def cmd_get(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    clue = build_clue_detail(h, args.id, args.preview_dir)
    out_json({"ok": True, "clue": clue})


def cmd_update(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cdir = clue_dir(h, args.id)
    cjson = os.path.join(cdir, "clue.json")
    if not os.path.isfile(cjson):
        fail(f"Indizio non trovato: {args.id}")
    with open(cjson, "r", encoding="utf-8") as f:
        meta = json.load(f)

    if "human_hints" not in meta:
        meta["human_hints"] = []
    if not meta.get("vdr"):
        if meta.get("feedback"):
            meta["vdr"] = "\n".join(
                f"[{fb.get('kind', 'nota').upper()}] {fb.get('text', '').strip()}"
                for fb in meta["feedback"]
                if (fb.get("text") or "").strip()
            )
        else:
            meta["vdr"] = ""

    try:
        patch = json.loads(args.json)
    except Exception as e:
        fail(f"JSON patch non valido: {e}")

    allowed = {"title", "body", "status", "solution", "hints", "human_hints", "vdr", "feedback", "agents"}
    for k, v in patch.items():
        if k in allowed:
            meta[k] = v
    meta["updated_at"] = now_iso()

    with open(cjson, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    write_indizio_md(h, meta)
    load_index(h)

    if args.retriage:
        res = run_triage_on_clue(h, args.id, args.preview_dir)
        out_json({"ok": True, "clue": res["clue"]})
    else:
        out_json({"ok": True, "clue": build_clue_detail(h, args.id, args.preview_dir)})


def cmd_set_active(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cdir = clue_dir(h, args.id)
    if not os.path.isfile(os.path.join(cdir, "clue.json")):
        fail(f"Indizio non trovato: {args.id}")
    idx = load_index(h)
    idx["active_id"] = args.id
    save_index(h, idx)
    out_json({"ok": True, "active_id": args.id})


def cmd_delete(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cdir = clue_dir(h, args.id)
    if not os.path.isdir(cdir):
        fail(f"Indizio non trovato: {args.id}")
    trash = os.path.join(indizi_root(h), ".trash")
    os.makedirs(trash, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    shutil.move(cdir, os.path.join(trash, f"{args.id}-{ts}"))
    idx = load_index(h)
    out_json({"ok": True, **idx})


def copy_into_files(cdir: str, src_paths: list[str]) -> list[str]:
    fdir = os.path.join(cdir, "files")
    os.makedirs(fdir, exist_ok=True)
    added = []
    for sp in src_paths:
        sp = os.path.abspath(os.path.expanduser(sp))
        if not os.path.isfile(sp):
            continue
        base = os.path.basename(sp)
        stem, ext = os.path.splitext(base)
        target_name = base
        n = 2
        while os.path.exists(os.path.join(fdir, target_name)):
            target_name = f"{stem}-{n}{ext}"
            n += 1
        shutil.copy2(sp, os.path.join(fdir, target_name))
        added.append(target_name)
    return added


def cmd_add_files(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cdir = clue_dir(h, args.id)
    cjson = os.path.join(cdir, "clue.json")
    if not os.path.isfile(cjson):
        fail(f"Indizio non trovato: {args.id}")
    added = copy_into_files(cdir, args.files)
    if args.triage:
        res = run_triage_on_clue(h, args.id, args.preview_dir)
        out_json({"ok": True, "added": added, "clue": res["clue"]})
    else:
        out_json({"ok": True, "added": added, "clue": build_clue_detail(h, args.id, args.preview_dir)})


def cmd_paste_clipboard(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cdir = clue_dir(h, args.id)
    if not os.path.isfile(os.path.join(cdir, "clue.json")):
        fail(f"Indizio non trovato: {args.id}")

    # 1. Check clipboard file URL
    rc_f, f_out, _ = run_cmd(["osascript", "-e", "POSIX path of (the clipboard as «class furl»)"], timeout=5)
    if rc_f == 0 and f_out.strip() and os.path.isfile(f_out.strip()):
        added = copy_into_files(cdir, [f_out.strip()])
        if added:
            if args.triage:
                run_triage_on_clue(h, args.id, args.preview_dir)
            clue = build_clue_detail(h, args.id, args.preview_dir)
            out_json({"ok": True, "kind": "file", "filename": added[0], "clue": clue})

    # 2. Try PNGf or TIFF image from clipboard
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    fdir = os.path.join(cdir, "files")
    os.makedirs(fdir, exist_ok=True)
    fname = f"clip-{ts}.png"
    dst = os.path.join(fdir, fname)
    n = 2
    while os.path.exists(dst):
        fname = f"clip-{ts}-{n}.png"
        dst = os.path.join(fdir, fname)
        n += 1

    png_script = (
        f'set outFile to POSIX file "{dst}"\n'
        'set imgData to the clipboard as «class PNGf»\n'
        'set fh to open for access outFile with write permission\n'
        'set eof fh to 0\n'
        'write imgData to fh\n'
        'close access fh'
    )
    rc_png, _, _ = run_cmd(["osascript", "-e", png_script], timeout=8)
    saved_img = rc_png == 0 and os.path.isfile(dst) and os.path.getsize(dst) > 0

    if not saved_img:
        if os.path.isfile(dst):
            try:
                os.remove(dst)
            except OSError:
                pass
        with tempfile.NamedTemporaryFile(suffix=".tiff", delete=False) as tf:
            tmp_tiff = tf.name
        try:
            tiff_script = (
                f'set outFile to POSIX file "{tmp_tiff}"\n'
                'set imgData to the clipboard as «class TIFF»\n'
                'set fh to open for access outFile with write permission\n'
                'set eof fh to 0\n'
                'write imgData to fh\n'
                'close access fh'
            )
            rc_tf, _, _ = run_cmd(["osascript", "-e", tiff_script], timeout=8)
            if rc_tf == 0 and os.path.isfile(tmp_tiff) and os.path.getsize(tmp_tiff) > 0:
                rc_conv, _, _ = run_cmd(["sips", "-s", "format", "png", tmp_tiff, "--out", dst], timeout=10)
                saved_img = rc_conv == 0 and os.path.isfile(dst) and os.path.getsize(dst) > 0
        finally:
            try:
                os.remove(tmp_tiff)
            except OSError:
                pass

    if saved_img:
        _, pfile = stage_preview(dst, args.preview_dir, f"{args.id}__{fname}")
        if args.triage:
            run_triage_on_clue(h, args.id, args.preview_dir)
        clue = build_clue_detail(h, args.id, args.preview_dir)
        out_json({
            "ok": True,
            "kind": "image",
            "filename": fname,
            "abs_path": dst,
            "preview_filename": pfile,
            "preview_rel": f"data/caccia/preview/{pfile}" if pfile else None,
            "clue": clue,
        })

    # 3. Fallback to plain text via pbpaste
    rc_txt, txt_out, _ = run_cmd(["pbpaste"], timeout=5)
    if rc_txt == 0 and txt_out:
        out_json({"ok": True, "kind": "text", "text": txt_out})

    out_json({"ok": True, "kind": "empty"})


def cmd_triage(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    res = run_triage_on_clue(h, args.id, args.preview_dir)
    out_json(res)


def cmd_geo(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    cat_path = os.path.join(h, "materials", "geo", "places_catalog.jsonl")
    if not os.path.isfile(cat_path):
        fail(f"Catalogo geo non trovato: {cat_path}")

    items = []
    with open(cat_path, "r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                items.append(json.loads(line))

    if args.category:
        cats = {c.strip().lower() for c in args.category.split(",") if c.strip()}
        if cats and "all" not in cats:
            items = [x for x in items if x.get("category", "").lower() in cats]

    if args.comune:
        qc = args.comune.strip().lower()
        items = [x for x in items if x.get("comune") and qc in x["comune"].lower()]

    if args.length is not None and args.length > 0:
        items = [x for x in items if x.get("len") == args.length]

    mode = (args.mode or "search").lower()
    q = (args.query or "").strip()

    if mode == "search" and q:
        try:
            rx = re.compile(q, re.IGNORECASE)
        except re.error:
            rx = re.compile(re.escape(q), re.IGNORECASE)
        nq = normalize_geo(q)
        filtered = []
        for x in items:
            hay = " ".join(filter(None, [x.get("name"), x.get("address"), x.get("comune")]))
            if rx.search(hay) or (nq and nq in x.get("norm", "")):
                filtered.append(x)
        items = filtered

    elif mode == "anagram":
        nq = normalize_geo(q)
        if not nq:
            items = []
        else:
            key = "".join(sorted(nq))
            items = [x for x in items if x.get("anagram_key") == key]

    elif mode == "subanagram":
        nq = normalize_geo(q)
        if not nq:
            items = []
        else:
            q_cnt = Counter(nq)
            filtered = []
            for x in items:
                icnt = Counter(x.get("norm", ""))
                if not icnt:
                    continue
                if all(icnt[k] <= q_cnt[k] for k in icnt) or all(q_cnt[k] <= icnt[k] for k in q_cnt):
                    filtered.append(x)
            items = filtered

    elif mode == "pattern":
        if not q:
            items = []
        else:
            try:
                rx = re.compile(q, re.IGNORECASE)
            except re.error as e:
                fail(f"Pattern regex non valido: {e}")
            items = [x for x in items if rx.search(x.get("norm", ""))]

    elif mode == "near":
        parts = [p.strip() for p in q.replace(";", ",").split(",") if p.strip()]
        if len(parts) < 2:
            fail("Modalità raggio richiede coordinate 'lat,lon' (es. 40.626,14.375)")
        try:
            lat = float(parts[0])
            lon = float(parts[1])
        except ValueError:
            fail("Coordinate non valide: usa formato 'lat,lon'")
        radius = float(args.radius or 1000.0)
        near_items = []
        for x in items:
            if x.get("lat") is not None and x.get("lon") is not None:
                d = haversine_m(lat, lon, x["lat"], x["lon"])
                if d <= radius:
                    xc = dict(x)
                    xc["distance_m"] = round(d, 1)
                    near_items.append(xc)
        near_items.sort(key=lambda x: x["distance_m"])
        items = near_items

    total = len(items)
    limit = max(1, min(int(args.limit or 60), 250))
    out_json({"ok": True, "total": total, "results": items[:limit]})


def cmd_preview_image(args):
    src = os.path.abspath(os.path.expanduser(args.src))
    if not os.path.isfile(src):
        fail(f"Immagine non trovata: {src}")
    dst, fname = stage_preview(src, args.preview_dir, args.name)
    if not dst:
        fail("Impossibile preparare anteprima immagine")
    out_json({
        "ok": True,
        "abs_path": dst,
        "filename": fname,
        "preview_rel": f"data/caccia/preview/{fname}",
    })


def cmd_tile_lookup(args):
    h = os.path.abspath(os.path.expanduser(args.harness))
    idx_p = os.path.join(h, "materials", "geo", "cai", "tiles_index.json")
    if not os.path.isfile(idx_p):
        fail(f"Indice tessere CAI non trovato: {idx_p}")
    with open(idx_p, "r", encoding="utf-8") as f:
        tdata = json.load(f)

    tiles = tdata.get("tiles") or []
    matches = []
    if args.tile:
        q = os.path.basename(args.tile).lower()
        q_stem = os.path.splitext(q)[0]
        matches = [
            t for t in tiles
            if os.path.basename(t.get("file", "")).lower() == q or t.get("id", "").lower() == q_stem
        ]
    elif args.lat is not None and args.lon is not None:
        matches = [
            t for t in tiles
            if t["south"] <= args.lat <= t["north"] and t["west"] <= args.lon <= t["east"]
        ]
    else:
        fail("Specifica --tile oppure --lat e --lon")

    out_tiles = []
    for t in matches:
        rel_file = t.get("file", "")
        abs_p = os.path.join(h, rel_file)
        exists = os.path.isfile(abs_p)
        entry = {**t, "abs_path": abs_p, "exists": exists}
        if exists and args.preview_dir:
            _, pfile = stage_preview(abs_p, args.preview_dir, os.path.basename(abs_p))
            if pfile:
                entry["preview_filename"] = pfile
                entry["preview_rel"] = f"data/caccia/preview/{pfile}"
        out_tiles.append(entry)

    out_json({"ok": True, "tiles": out_tiles})


REQUIRED_TOOLS = ["pdftotext", "exiftool", "ffmpeg"]
OPTIONAL_TOOLS = ["sips", "osascript", "pbpaste", "qlmanage"]


def cmd_healthcheck(_args) -> None:
    def probe(bin_name: str) -> dict:
        path = shutil.which(bin_name)
        return {"name": bin_name, "path": path, "available": bool(path)}

    required = [probe(b) for b in REQUIRED_TOOLS]
    optional = [probe(b) for b in OPTIONAL_TOOLS]
    out_json({
        "ok": True,
        "python": sys.version.split()[0],
        "platform": sys.platform,
        "required": required,
        "optional": optional,
        "missing_required": [t["name"] for t in required if not t["available"]],
        "missing_optional": [t["name"] for t in optional if not t["available"]],
    })


def main():
    parser = argparse.ArgumentParser(description="Herdr Caccia al Tesoro CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init")
    p_init.add_argument("--harness", required=True)

    p_list = sub.add_parser("list")
    p_list.add_argument("--harness", required=True)

    p_create = sub.add_parser("create")
    p_create.add_argument("--harness", required=True)
    p_create.add_argument("--title", required=True)
    p_create.add_argument("--number", type=int)
    p_create.add_argument("--body", default="")
    p_create.add_argument("--preview-dir")

    p_get = sub.add_parser("get")
    p_get.add_argument("--harness", required=True)
    p_get.add_argument("--id", required=True)
    p_get.add_argument("--preview-dir")

    p_upd = sub.add_parser("update")
    p_upd.add_argument("--harness", required=True)
    p_upd.add_argument("--id", required=True)
    p_upd.add_argument("--json", required=True)
    p_upd.add_argument("--retriage", action="store_true")
    p_upd.add_argument("--preview-dir")

    p_act = sub.add_parser("set-active")
    p_act.add_argument("--harness", required=True)
    p_act.add_argument("--id", required=True)

    p_del = sub.add_parser("delete")
    p_del.add_argument("--harness", required=True)
    p_del.add_argument("--id", required=True)

    p_add = sub.add_parser("add-files")
    p_add.add_argument("--harness", required=True)
    p_add.add_argument("--id", required=True)
    p_add.add_argument("--files", nargs="+", required=True)
    p_add.add_argument("--triage", action="store_true")
    p_add.add_argument("--preview-dir")

    p_paste = sub.add_parser("paste-clipboard")
    p_paste.add_argument("--harness", required=True)
    p_paste.add_argument("--id", required=True)
    p_paste.add_argument("--triage", action="store_true")
    p_paste.add_argument("--preview-dir")

    p_tri = sub.add_parser("triage")
    p_tri.add_argument("--harness", required=True)
    p_tri.add_argument("--id", required=True)
    p_tri.add_argument("--preview-dir")

    p_geo = sub.add_parser("geo")
    p_geo.add_argument("--harness", required=True)
    p_geo.add_argument("--mode", default="search")
    p_geo.add_argument("--query", default="")
    p_geo.add_argument("--category", default="")
    p_geo.add_argument("--comune", default="")
    p_geo.add_argument("--length", type=int)
    p_geo.add_argument("--radius", type=float, default=1000.0)
    p_geo.add_argument("--limit", type=int, default=60)

    p_prev = sub.add_parser("preview-image")
    p_prev.add_argument("--src", required=True)
    p_prev.add_argument("--preview-dir", required=True)
    p_prev.add_argument("--name")

    p_tile = sub.add_parser("tile-lookup")
    p_tile.add_argument("--harness", required=True)
    p_tile.add_argument("--tile")
    p_tile.add_argument("--lat", type=float)
    p_tile.add_argument("--lon", type=float)
    p_tile.add_argument("--preview-dir")

    p_pf = sub.add_parser("pollogpt-fetch")
    p_pf.add_argument("--harness", required=True)
    p_pf.add_argument("--staging-dir", required=True)

    p_pa = sub.add_parser("pollogpt-apply")
    p_pa.add_argument("--harness", required=True)
    p_pa.add_argument("--staged", required=True)
    p_pa.add_argument("--id", help="existing clue to merge into; omit to create a new one")
    p_pa.add_argument("--preview-dir")

    sub.add_parser("healthcheck")

    args = parser.parse_args()
    handlers = {
        "init": cmd_init,
        "list": cmd_list,
        "create": cmd_create,
        "get": cmd_get,
        "update": cmd_update,
        "set-active": cmd_set_active,
        "delete": cmd_delete,
        "add-files": cmd_add_files,
        "paste-clipboard": cmd_paste_clipboard,
        "triage": cmd_triage,
        "geo": cmd_geo,
        "preview-image": cmd_preview_image,
        "tile-lookup": cmd_tile_lookup,
        "pollogpt-fetch": cmd_pollogpt_fetch,
        "pollogpt-apply": cmd_pollogpt_apply,
        "healthcheck": cmd_healthcheck,
    }
    try:
        handlers[args.cmd](args)
    except SystemExit:
        raise
    except Exception as e:
        fail(str(e))


if __name__ == "__main__":
    main()
