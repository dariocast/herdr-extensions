# Herdr Extensions & Customizations

Root workspace repository for custom Herdr mods, layouts, and integrations.

## Repository Structure

```
herdr-extensions/
├── layouts/
│   ├── worklog.json                # Custom layout incorporating worklog, files-enhanced & changes-enhanced
│   └── caccia.json                 # Race-day layout for Caccia al Tesoro (panel open on caccia + status bar widget)
└── mods/
    ├── caccia/                     # Caccia al Tesoro solver workbench (indizi, triage, notes, Geo & CAI, cipher lab, AI launch)
    ├── radio/                      # Claude FM player in the status bar (same stream as Claude Code's /radio)
    ├── teletune/                   # TeleTune panel next to Files/Changes: search and play tracks and playlists
    ├── layout-guard/               # Shows optional blocks only when their mods/programs are installed
    ├── files-enhanced/             # Enhanced file explorer panel
    │   ├── main.js                 # Mod entry point with text extraction & native actions
    │   ├── mod.json                # Placement configuration
    │   ├── *.svg                   # UI Icons & chevrons
    │   ├── jsconfig.json           # JS/TS Editor configuration
    │   └── gpui-kit.d.ts           # GPUI type definitions
    └── changes-enhanced/           # Enhanced Changes panel with SourceTree-style git commit graph
        ├── main.js                 # Mod entry point with uncommitted changes & branch tree
        ├── mod.json                # Placement configuration
        ├── *.svg                   # Branch, tag, copy, refresh icons
        ├── jsconfig.json           # JS/TS Editor configuration
        └── gpui-kit.d.ts           # GPUI type definitions
```

## Installed Mod

### `files-enhanced`
An enhanced replacement for Herdr's built-in `files` mod:
- **Text Extraction**: Automatically extracts and previews readable text from `.docx`, `.pdf`, `.pptx`, `.rtf`, `.odt` without crashing or showing binary error blocks.
  - PDF: Uses `pdftotext` (layout-aware, fast text extraction).
  - DOCX / DOC / RTF: Uses macOS `textutil` with a Python `zipfile` fallback.
  - PPTX: Uses a lightweight slide extractor using standard Python XML parsing.
- **Native System Actions**:
  - **Open with Default App**: Opens Word, Preview, Acrobat, PowerPoint, etc. (`open` / `Start-Process` / `xdg-open`).
  - **Quick Look (macOS)**: Native floating macOS Quick Look preview (`qlmanage -p`).
  - **Reveal in Finder / File Manager**: Reveals the file in Finder (`open -R`).
  - **Copy Path**: Copies the absolute path to clipboard.
- **Rich Document / Binary Cards**:
  - Displays formatted badge, file size, full path, and prominent action buttons for binary files (images, archives, executables, spreadsheets).
- **File Type Badges in Tree**:
  - Color-coded badges for PDF, DOC, PPT, XLS, IMG, ZIP, BIN in the file list.
- **In-Place Code / Text Editing & Saving**:
  - Open any plain text or code file (`.js`, `.ts`, `.json`, `.md`, `.py`, `.yaml`, etc.) to edit directly in the panel.
  - Full syntax highlighting, line numbers, code folding, and cursor selection.
  - Real-time modification tracking with dirty state dot indicator (`●`).
  - **Save Button**: Active state and feedback in the top toolbar.
  - **Keyboard Shortcut**: Press `Cmd+S` (macOS) or `Ctrl+S` (Linux/Windows) to save changes atomically to disk.
- **Context Menus for Files & Folders**:
  - Triggered via **Right-Click** or the dedicated **`···` menu button** on each row.
  - **File Actions**: Preview in Panel, Open with Default App, Quick Look (macOS), Reveal in Finder / File Manager, Open Containing Folder in Terminal Tab, Split Terminal Right, Copy Relative Path, Copy Full Absolute Path.
  - **Folder Actions**: Open in New Terminal Tab, Split Terminal Right, Split Terminal Down, Open in Finder / File Manager, Copy Relative Path, Copy Full Absolute Path, Expand/Collapse Folder.

### `changes-enhanced`
An enhanced replacement for Herdr's built-in `changes` mod:
- **Dual Working Tree & Git Tree View**:
  - View modes: **Split** (both), **Changes only**, or **Tree only** with collapsible sections.
  - Full working tree changes (status, file list, syntax diff preview, commit message, commit button).
- **SourceTree-style Git Graph & Branch History**:
  - Colorful multi-lane commit tree (SourceTree color palette: blue, orange, green, purple, cyan, etc.).
  - Distinguishes **HEAD** commit (outer ring + center dot), normal branch commits, and merge commits.
  - Multi-parent merge branch connectors.
  - **Ref Badges**:
    - Local branches (blue pills with branch icon)
    - Remote branches (orange/tan pills)
    - Tags (green pills with tag icon)
    - HEAD indicator
  - SourceTree-compatible table columns:
    - **Graph**: Vector lane lines and commit markers
    - **Description**: Ref badges + commit message
    - **Commit**: Short commit SHA with 1-click copy
    - **Author**: Author name
    - **Date**: Formatted timestamp (`YYYY-MM-DD HH:mm`)
- **Interactive Commit Inspector**:
  - Click any commit in the tree to expand full commit details, full 40-char SHA copy, author, relative date, and stat breakdown.

### `radio`
Un piccolo player di **Claude FM** nella barra di stato, accanto alla voce worklog: lo stesso stream che apre il
comando `/radio` di Claude Code (`https://clau.de/radio`, una diretta YouTube), riprodotto senza browser.
- **Clic**: avvia / ferma. Mentre suona mostra un equalizzatore animato e il volume.
- **Volume**: i pulsanti `−` / `+` accanto alla percentuale (visibili mentre suona; a 0 diventa "muto"), oppure
  la rotella del mouse sopra il player: passi del 5% (ffplay riparte con l'URL già risolto, senza rifare la
  richiesta a YouTube).
- **Palette**: `Claude FM: avvia / ferma la radio`, `alza il volume`, `abbassa il volume`.
- **Riconnessione**: se lo stream cade o l'URL scade (le URL HLS di YouTube durano qualche ora), `player.sh` lo
  risolve di nuovo da solo.
- Si ferma quando herdr si chiude; cambiando layout riprende a suonare nel nuovo layout.

**Requisiti.** `yt-dlp` e `ffmpeg` (per `ffplay`): `brew install yt-dlp ffmpeg`. Lo stato del player sta in
`~/.config/herdr-app/data/radio/` (pid, volume, stato).

**Come funziona.** `main.js` disegna il controllo e chiama `player.sh` via `exec`: `start` lancia in background
(`nohup`) un ciclo che risolve lo stream con `yt-dlp -g` e lo suona con `ffplay -nodisp`; `stop`, `status` e
`volume` agiscono su quel processo attraverso i file di stato.

### `teletune`
Un'icona musicale accanto a **Files** e **Changes**: un clic apre (o chiude) un pannello leggero per cercare e
ascoltare la musica di **TeleTune**, sopra il daemon della CLI (`../teletune/cli`).
- **Mini player** in alto: brano, artista, avanzamento, shuffle / precedente / play-pausa / successivo / repeat,
  volume `−` / `+`.
- **Libreria**: i brani offline e cloud, filtrati mentre scrivi (la stessa ricerca di TeleTune Desktop). Un clic
  suona il brano e mette in coda la lista mostrata; Invio suona il primo risultato.
- **Playlist**: le playlist salvate; un clic apre la lista, **Riproduci** la suona tutta.
- **Telegram**: Invio manda la ricerca al bot (`@vkmusbot`); i risultati compaiono con durata e bitrate, ‹ › cambia
  pagina, un clic scarica il brano dal bot e lo suona. Se in Libreria non c'è niente, un pulsante porta la stessa
  ricerca su Telegram. Senza login, **Accedi a Telegram** apre `teletune auth` in una tab.
- L'icona diventa color accento mentre la musica suona. Palette: `TeleTune: apri / chiudi il pannello`,
  `play / pausa`, `brano successivo`, `brano precedente`.

**Come funziona.** Al primo uso il mod avvia `teletune daemon --port 47770` come terminale di herdr-core
(`hc run --bg`, nome `teletune-daemon`, label `app=teletune`) con cartella di lavoro `../teletune/cli`, così il daemon
trova le credenziali Telegram in `../local.properties`; poi parla con le sue API HTTP via `fetch`. Il daemon resta
acceso anche chiudendo herdr (la musica continua): si ferma con `hc kill teletune-daemon`.

**Requisiti.** La CLI compilata in `~/Workspaces/Others/teletune/cli/bin/teletune`
(`cd ../teletune/cli && go build -o ./bin/teletune ./cmd/teletune`), oppure `teletune` nel PATH (in quel caso il
daemon lavora nella home e le credenziali vengono da `~/.teletune/.env` o dall'ambiente); un'altra cartella si indica
con la prop `cli`. Senza CLI l'icona non compare (vedi `layout-guard`); se il pannello viene aperto lo stesso, dice
come installarla.

**Nel layout.** Il blocco `tabs` sta in una riga `tabs-row` insieme a `teletune-button`
(`{ "mod": "teletune", "props": { "view": "button" } }`, 40 px); lo stack `panel-body` ha il figlio `teletune`
(`{ "mod": "teletune", "props": { "view": "panel" } }`). Cambiando space il mod `tabs` richiude il
pannello quando era aperto TeleTune (ricorda solo Files e Changes).

### `layout-guard`
Tiene in piedi il layout `worklog` quando qualcosa non è installato. Un blocco che nomina un mod inesistente non
rompe il layout ma mostra "… did not load" in rosso e lascia un errore in `herdr-app status`; un blocco nascosto
nel file del layout invece non carica il suo mod. Quindi i blocchi facoltativi partono con `"hidden": true` e questo
mod, in un blocco da 0 px nella barra di stato, li mostra solo se le loro dipendenze ci sono:

| Blocchi | Mod richiesti | Programma (basta uno) |
| --- | --- | --- |
| `worklog-bar-block`, `worklog-card-block` | `worklog-bar`, `worklog-card`, `worklog-dialog` | `worklog` |
| `teletune-button` | `teletune` | `~/Workspaces/Others/teletune/cli/bin/teletune`, `teletune` |

Le regole stanno nelle props del blocco (`{ "blocks", "mods", "any" }`). Ricontrolla ogni minuto: installare
`worklog` o compilare la CLI di TeleTune fa comparire il blocco senza riavviare; toglierli lo fa sparire. Limite:
se un mod viene tolto mentre il suo blocco è visibile, l'errore resta in `herdr-app status` fino al prossimo
caricamento del layout (il blocco però sparisce). La radio non ha bisogno del guard: senza `yt-dlp`/`ffmpeg` lo dice
lei al primo clic.

### `caccia`
Workbench da "mente" per gestire la **Caccia al Tesoro di Sorrento** direttamente dentro Herdr sopra il repo
`caccia-harness`. Il path viene risolto in ordine: prop `harness` del blocco, Space attivo (`caccia-harness` o cartella
che la contiene), path persistito in `~/.config/herdr-app/data/caccia/harness.path` dopo la prima risoluzione andata a buon
fine, scansione di candidati comuni (`~/Documents/1 Projects/caccia-harness`, `~/Documents/caccia-harness`,
`~/Projects/caccia-harness`, `~/Workspaces/caccia-harness`, ecc. — ciascuno validato con `AGENTS.md`), fallback cablato.
Ogni candidato scelto viene salvato per le sessioni successive. Al boot il mod lancia anche `caccia-cli.py healthcheck`
per verificare `pdftotext` / `exiftool` / `ffmpeg` (richiesti) e `sips` / `osascript` / `pbpaste` / `qlmanage` (opzionali):
se qualcosa manca, arriva una notifica nativa con l'indicazione del `brew install` necessario.
- **Header & Orchestrazione Agenti IA:** selettore indizi (`+ Nuovo`, stato *In corso / Risolto*), chip live degli agenti
  attivi sull'indizio (`working`/`done`/`blocked`/`idle`, clic per focus), lancio rapido **▶ IA** in una nuova tab dello
  Space dedicato (`Caccia`) o in **Split 2 IA**, con prompt pre-impostato su `AGENTS.md` e `indizi/<nn-slug>/`.
- **Scheda `Indizio`:** titolo, testo grezzo con salvataggio e sync automatico su `indizio.md`, cattura rapida da
  **Clipboard** (`📋 Incolla` per screenshot/immagini/testo) e `File…`, inserimento rapido di **Aiuti 1/2** e **Feedback V.D.R.**
  con pulsante **⚡ Invia all'IA**, più riquadro **Triage Automatico** (`caccia-cli.py` + spettrogramma/reverse audio con `ffmpeg`,
  testo/layer PDF, SVG nascosti, colori HEX, EXIF, ZIP dotfiles).
- **`Importa da PolloGPT`** (scheda `Indizio` e palette): avvia `claude -p` con i soli strumenti PolloGPT `indizio` e
  `allegato`, usando il login MCP di Claude Code. Traccia e aiuti entrano solo se coincidono alla lettera con la risposta
  originale; il V.D.R. prende solo le parti evidenziate `[verde]`/`[giallo]` nelle «Fonti certe». Non cancella mai dati
  locali e chiede conferma prima di creare o cambiare indizio. Originale e allegati letti in `files/pollogpt/`.
  La lavagna degli agenti non viene salvata. Se Intersfacc dà l'indizio per «(risolto)», compare **Segna risolto**.
  Logica in `pollogpt_import.py`, test in `test_pollogpt.py`.
- **Indizio concluso:** passando a **✓ Risolto** senza una soluzione salvata, il mod incolla all'agente la richiesta di
  registrarla (serve Invio). L'agente la cerca nella conversazione, poi su Intersfacc (ragionamento accettato nel silenzio
  o V.D.R. verde) e la chiede all'operatore solo se non la trova.
- **Scheda `Appunti`:** editor Markdown nativo su `indizi/<nn-slug>/notes.md` (`Cmd+S`, autosave, chip `[VALIDATO]` /
  `[IPOTESI]` / `[SCARTATO]`, sync bidirezionale via `watchFolder` quando gli agenti modificano il file).
- **Scheda `Geo & CAI`:** ricerca istantanea su `places_catalog.jsonl` (`Cerca`, `Anagramma`, `Sub-anagramma`, `Pattern`,
  `Raggio` + filtri categoria/comune/lunghezza) e anteprima integrata delle tessere JPEG della **Cartina CAI Monti Lattari**
  con zoom Quick Look e lookup di prossimità.
- **Scheda `Lab`:** decodifica live in puro JS (Cesare 26/21 IT con scoring italiano, Vigenère, Base64, Hex ↔ ASCII, Binario
  5/7/8-bit, Morse, A1Z26, statistiche acrostici/maiuscole) con invio in 1 clic verso `Geo & CAI` o `Appunti`.

**Layout dedicato `layouts/caccia.json`.** Apre il pannello destro direttamente su `caccia` (440 px) e aggiunge nella
barra di stato `caccia-bar` con l'indizio attivo e i pulsanti rapidi `Incolla` e `▶ IA`.

**Palette:** `Caccia: apri / chiudi il pannello`, `nuovo indizio`, `incolla dagli appunti`, `importa da PolloGPT`, `avvia agente IA`,
`ricerca Geo & Cartina CAI`, `apri Mini-Lab decodifica`.

## Linking into Herdr

Each mod developed here is symlinked into `~/.config/herdr-app/mods/<name>`:
```sh
ln -sfn /Users/dariocastellano/Projects/herdr-extensions/mods/files-enhanced ~/.config/herdr-app/mods/files-enhanced
ln -sfn /Users/dariocastellano/Projects/herdr-extensions/mods/radio ~/.config/herdr-app/mods/radio
ln -sfn /Users/dariocastellano/Projects/herdr-extensions/mods/teletune ~/.config/herdr-app/mods/teletune
ln -sfn /Users/dariocastellano/Projects/herdr-extensions/mods/layout-guard ~/.config/herdr-app/mods/layout-guard
ln -sfn /Users/dariocastellano/Projects/herdr-extensions/mods/caccia ~/.config/herdr-app/mods/caccia
cp /Users/dariocastellano/Projects/herdr-extensions/layouts/caccia.json ~/.config/herdr-app/layouts/caccia.json
```
*(Nota: Herdr rileva i layout nella cartella `~/.config/herdr-app/layouts/` solo da file regolari, non da symlink).*
And referenced in layout files under `~/.config/herdr-app/layouts/`.

Nota: con le cartelle collegate via symlink il ricaricamento a caldo non vede le modifiche (gli eventi del file system
arrivano col percorso reale). Per far ripartire un mod dopo una modifica, cambia layout e torna indietro, oppure
cambia per un momento le `props` del suo blocco nel layout.
