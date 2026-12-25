# Herdr Caccia al Tesoro Extension — Design Spec

**Date:** 2026-12-12
**Target Repos:**
- Extension & Layouts: `/Users/dariocastellano/Projects/herdr-extensions` (`mods/caccia/`, `layouts/caccia.json`)
- Knowledge & Harness: `~/Documents/1 Projects/caccia-harness`

---

## 1. Purpose & Scope

Build a native Herdr workbench extension (`caccia`) designed as a fast **individual solver ("mente")** during the *Caccia al Tesoro di Natale di Sorrento*, layered cleanly on top of `caccia-harness` without duplicating team-wide V.D.R. printing/counter logistics.

Core capabilities:
1. **Fast Clue Intake & Clipboard Capture**: Create/switch clues, paste raw text or clipboard screenshots/images (`osascript` PNG/TIFF + `sips` / `furl`), attach arbitrary files via `pickFiles`, and auto-sync `indizio.md`.
2. **Deterministic Triage (`caccia-cli.py`)**: Run `AGENTS.md` Step 1 checks automatically on text and files (word/line counts, acrostics, uppercase extracts, regex Base64/Hex/Binary/Morse/coords, EXIF/metadata, image `#RRGGBB` palette + ASCII check, PDF text + hidden-object markers, SVG layers/hidden nodes/hex colors, audio spectrogram PNG + reverse WAV via `ffmpeg`, video mute/Rebus detection, ZIP dotfiles check).
3. **AI Agent Orchestration**: Launch single or split-pane AI agents (`knownAgents()`) inside a dedicated `Caccia` Herdr Space on `caccia-harness` pre-loaded with `AGENTS.md` + `indizi/<id>/indizio.md`, display live agent status chips (`working`/`done`/`blocked`/`idle`), focus agent panes, and push delta updates (`Aiuto 1/2`, `V.D.R. feedback`, scratchpad notes) straight into the active agent terminal.
4. **Shared Markdown Scratchpad (`notes.md`)**: Native GPUI `Editor` with `Cmd+S`, debounced autosave, quick `[VALIDATO]` / `[IPOTESI]` / `[SCARTATO]` chips, and live `watchFolder` sync when agents edit `notes.md`.
5. **Geo & CAI Map Viewer**: Interactive UI for `materials/geo/places_catalog.jsonl` (`search`, `anagram`, `subanagram`, `pattern`, `near`) with filters (`category`, `comune`, `length`) and inline preview of `materials/geo/cai/tiles/*.jpg` + 1-click Quick Look zoom and proximity lookup.
6. **Zero-Latency Cipher Lab (`ciphers.js`)**: Instant pure-JS Caesar (26 EN & 21 IT sorted by Italian heuristic score), Vigenère, Base64, Hex/ASCII, Binary (5/7/8-bit), Morse, A1Z26, and string/anagram statistics with 1-click handoff to `Geo & CAI` or `Appunti`.

---

## 2. Architecture (Approach A)

- **`mods/caccia/` (Native GPUI JS Mod)**:
  - `main.js`: Entry point routing `props.view` (`"button"`, `"panel"`, `"bar"`) and palette `nextCommand()` actions.
  - `button.js`: 40 px header icon in `tabs-row` (accent-tinted when a clue is active).
  - `bar.js`: Compact status-bar pill (`layouts/caccia.json`) with active clue badge and quick `📋` / `▶ IA` actions.
  - `panel.js`: Root workbench state, header (clue selector, `+ Nuovo`, live agent chips, `▶ Avvia IA` / `Split 2 IA`), folder watcher, and tab switcher.
  - `tab_clue.js`, `tab_notes.js`, `tab_geo.js`, `tab_lab.js`: Focused UI views for the 4 tabs.
  - `api.js`: Bridge to `caccia-cli.py` via `herdr.exec`, Herdr Space/Tab/Terminal orchestration, `shared()` sync, and macOS Quick Look / Finder / Open helpers.
  - `ciphers.js`: Pure ES module with zero runtime dependencies.
- **`mods/caccia/caccia-cli.py` (Stateless Python 3 Stdlib CLI)**:
  - Uses Python 3.13 stdlib + system tools (`pdftotext`, `ffmpeg`/`ffprobe`, `exiftool`, `sips`, `osascript`, `pbpaste`, `strings`, `file`). Zero `pip` dependencies.
  - Outputs single-line or pretty JSON `{ "ok": true, ... }` for every command.
  - **Image Staging**: Because GPUI `image(path)` resolves paths relative to `appHome()`, `caccia-cli.py` stages images (CAI tiles, audio spectrograms, attached/pasted images) into `${appHome()}/data/caccia/preview/` (bounded to 40 cached files) so JS passes `"data/caccia/preview/<filename>"` to `image()`.

---

## 3. Disk Layout in `caccia-harness`

```text
caccia-harness/indizi/                  # Added to caccia-harness/.gitignore
├── index.json                          # { active_id, clues: [{ id, number, title, status, updated_at }] }
└── <nn-slug>/
    ├── clue.json                       # Canonical structured metadata
    ├── indizio.md                      # Generated Markdown brief for AI agents
    ├── triage.md                       # Generated deterministic triage report
    ├── notes.md                        # Shared human <-> AI scratchpad
    └── files/                          # Raw attachments & clipboard captures
        └── triage/                     # Generated artifacts (spectrogram PNG, reverse WAV, full PDF txt)
```

---

## 4. Layout Integration

- `layouts/caccia.json`: Dedicated race-day layout based on `worklog.json` with `panel` visible at `440px` (`active: "caccia"`), `caccia-button` visible in `tabs-row`, `caccia` in `panel-body`, and `caccia-bar` in `status-bar-row`. (`layouts/worklog.json` remains untouched.)

---

## 5. Verification Plan

1. `node --check mods/caccia/*.js` — verify JS syntax across all mod modules.
2. `node mods/caccia/test_ciphers.mjs` — unit tests for Caesar 21/26, Vigenère, Base64, Hex, Binary, Morse, A1Z26, and string analysis.
3. `python3 mods/caccia/test_cli.py` — automated integration tests in a temporary directory covering `init`, `create`, `list`, `get`, `update`, `add-files`, `triage` (text/SVG/ZIP), `geo` (5 modes against `places_catalog.jsonl`), `preview-image`, `tile-lookup`, and `delete`.
4. `python3 -m json.tool` validation on `mod.json`, `jsconfig.json`, and `layouts/caccia.json`.
5. Static audit confirming all SVG assets exist, all `gpui-kit`/`gpui-base`/`herdr` symbols match `gpui-kit.d.ts`, `checking()` guards side effects, and `close()` releases all retained states and watches.

---

## 6. PolloGPT Import (Approved 2026-12-13)

### Goal

Manually synchronize the current PolloGPT game clue into the active Caccia workbench clue, including official hints and team state, without requiring the operator to copy/paste the data. PolloGPT is read-only and remains accessed through the authenticated Antigravity MCP client.

> **Implemented 2026-12-25 with Claude Code** (`claude -p`) in place of `agy`: the event stream exposes raw MCP results,
> so official text is checked verbatim and highlights are parsed without the model. Readable images are also saved to
> `files/` for triage, marked as PolloGPT copies.

### Approaches considered

1. **Direct MCP from the Herdr mod:** rejected; the mod has no MCP/OAuth client and should not own credentials.
2. **Headless Antigravity CLI (`agy --print`):** selected; runs only on explicit operator action, works without an interactive agent tab, and uses the existing PolloGPT MCP authentication.
3. **Prompt an already-open agent:** not selected as the fetch mechanism because it requires a live tab and a further manual action.

### UI and orchestration

- Add an `Importa da PolloGPT` action to the `Indizio` tab and palette.
- The action launches one headless `agy` invocation. The prompt asks it to read the current `indizio` and each available `allegato`, and return a versioned, machine-readable import payload. No timer or polling is used.
- Validate the complete payload before changing local clue data. A failed command, authentication/quota error, invalid payload, or declined new-clue confirmation leaves local data unchanged and is reported in the panel.
- Match by clue number/title across all local clues. If it is the active local clue, merge into that clue. If it matches a different existing local clue, ask before switching to and merging into it. If no local clue matches, ask before creating and activating a new clue.
- After a successful import, show a concise change summary. If agents are active for the clue, offer an `⚡ Invia all'IA` action with the imported delta; never send it automatically.

### Field mapping and merge policy

- PolloGPT `traccia` replaces the local raw clue body: the remote game copy is authoritative for this field, including when a local edit differs.
- Official `aiuti` map to committee `hints`, deduplicated and never removed by import.
- Team `note` map to human hints and are merged without deleting locally entered human hints.
- Only propositions explicitly highlighted as correct map into the validated V.D.R. field. Append new propositions only when not already present; preserve all existing local V.D.R. text and never import unhighlighted reasoning as ground truth.
- For each readable attachment, create a clearly labelled Markdown record under `files/pollogpt/` (full PDF text in page batches; image description plus visible text). List unsupported video attachments without implying that their original binary was downloaded or deterministically triaged. Original binaries can still be attached manually through `File…` or clipboard capture.
- Never delete prior imported attachment records during a re-import. Re-imports must be idempotent for hints, highlighted propositions, and attachment records.

### Verification additions

- Unit tests for payload validation, mapping, title/number matching, deduplication, and non-destructive merges.
- CLI/bridge tests for malformed output, command/authentication failures, cancellation of new-clue confirmation, and successful import with unreadable video attachments.
- Manual verification with an authenticated `agy`/PolloGPT setup; no external MCP request is made by automated tests.
