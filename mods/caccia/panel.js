// Main Caccia al Tesoro solver workbench panel.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, TextareaState, EditorState } from "gpui-base";
import {
  theme,
  checking,
  settings,
  knownAgents,
  pickFiles,
  watchFolder,
  writeTextFile,
  readTextFile,
  run,
  notify,
} from "herdr";

import * as api from "./api.js";
import { renderClueTab } from "./tab_clue.js";
import { renderNotesTab } from "./tab_notes.js";
import { renderGeoTab } from "./tab_geo.js";
import { renderLabTab } from "./tab_lab.js";

const TABS = [
  { id: "clue", label: "Indizio" },
  { id: "notes", label: "Appunti" },
  { id: "geo", label: "Geo & CAI" },
  { id: "lab", label: "Lab" },
];

export class Panel {
  init(props, cx) {
    this.props = props;
    this.harness = api.harnessDir(props);
    this.status = "loading"; // loading | ready | error
    this.error = null;
    this.info = null;

    this.tab = "clue";
    this.clues = [];
    this.clue = null;
    this.creating = false;
    this.showClueMenu = false;
    this.showAgentMenu = false;
    this.installedAgents = [];
    this.selectedAgentKeys = new Set();

    this.busy = null;
    this.importPending = null; // fetched, waiting for the operator's confirmation
    this.importDone = null; // { clueId, summary, warnings } of the last import
    this.clueDirty = false;
    this.notesDirty = false;
    this.notesSavedValue = "";
    this.notesExternalUpdate = false;
    this.syncingClue = false;
    this.syncingNotes = false;

    this.fbKind = "hint";
    this.geoMode = "search";
    this.geoCategory = "";
    this.geoResults = [];
    this.geoTotal = 0;
    this.geoSelected = null;
    this.geoTile = null;
    this.geoError = null;
    this.geoSeq = 0;

    this.labText = "";
    this.labKey = "";
    this.labAlphabet = "26";
    this.labShowAllCaesar = false;

    this.flashMsg = null;
    this.flashTask = null;
    this.clueSaveTask = null;
    this.notesSaveTask = null;
    this.geoSearchTask = null;
    this.folderWatch = null;
    this.watchedDir = null;
    this.lastActionTs = 0;

    if (checking()) return;

    const t = theme();
    this.notesFocus = cx.focus_handle();

    this.newTitleInput = InputState.new({ placeholder: "Titolo / Nome dell'indizio…" });
    this.newTitleInput.on("submit", (_e, cx) => {
      cx.spawn(async (cx) => this.createClue(cx));
    });

    this.titleInput = InputState.new({ placeholder: "Titolo indizio…" });
    this.titleInput.on("change", (_e, cx) => {
      if (this.syncingClue || !this.clue) return;
      this.scheduleClueSave(cx);
    });

    this.bodyInput = TextareaState.new({
      placeholder: "Incolla o scrivi il testo grezzo dell'indizio (puoi incollare immagini direttamente)…",
      rows: 5,
    });
    this.bodyInput.set_auto_grow(4, 12);
    this.bodyInput.on("change", (_e, cx) => {
      if (this.syncingClue || !this.clue) return;
      this.scheduleClueSave(cx);
    });
    this.bodyInput.on("paste_other", (_e, cx) => {
      cx.spawn(async (cx) => this.pasteClipboard(cx));
    });

    this.fbInput = InputState.new({ placeholder: "Aggiungi uno spunto umano o un aiuto del Comitato…" });
    this.fbInput.on("submit", (_e, cx) => {
      cx.spawn(async (cx) => this.addHintOrFeedback(cx, false));
    });

    this.vdrInput = TextareaState.new({
      placeholder: "Parti di ragionamento validate e certe dal Comitato (Ground Truth unico)…",
      rows: 3,
    });
    this.vdrInput.set_auto_grow(3, 9);
    this.vdrInput.on("change", (_e, cx) => {
      if (this.syncingClue || !this.clue) return;
      this.scheduleClueSave(cx);
    });

    this.notesEditor = EditorState.new({
      language: "markdown",
      readonly: false,
      soft_wrap: true,
      line_numbers: false,
      font_family: settings().font_family,
      font_size: 12.5,
      value: "",
      syntax: {
        keyword: t.ansi5,
        string: t.ansi2,
        comment: t.dim,
        function: t.ansi4,
        type: t.ansi3,
        number: t.ansi1,
        constant: t.ansi6,
      },
    });
    this.notesEditor.on("change", (_e, cx) => {
      if (this.syncingNotes || !this.clue) return;
      const dirty = this.notesEditor.value() !== this.notesSavedValue;
      if (dirty !== this.notesDirty) {
        this.notesDirty = dirty;
        cx.notify();
      }
      if (dirty) {
        this.notesSaveTask?.cancel();
        this.notesSaveTask = cx.timer.after(1200, (cx) => {
          cx.spawn(async (cx) => this.saveNotes(cx));
        });
      }
    });

    this.geoQueryInput = InputState.new({ placeholder: "Cerca toponimo, via, anagramma, pattern o lat,lon…" });
    this.geoQueryInput.on("change", (_e, cx) => {
      this.scheduleGeoSearch(cx);
    });
    this.geoQueryInput.on("submit", (_e, cx) => {
      cx.spawn(async (cx) => this.runGeoSearch(cx));
    });

    this.geoComuneInput = InputState.new({ placeholder: "Comune (es. Sorrento)…" });
    this.geoComuneInput.on("change", (_e, cx) => {
      this.scheduleGeoSearch(cx);
    });
    this.geoComuneInput.on("submit", (_e, cx) => {
      cx.spawn(async (cx) => this.runGeoSearch(cx));
    });

    this.geoLenInput = InputState.new({ placeholder: "Lung." });
    this.geoLenInput.on("change", (_e, cx) => {
      this.scheduleGeoSearch(cx);
    });

    this.labInput = TextareaState.new({
      placeholder: "Testo cifrato, Base64, Hex, Binario, Morse, numeri o anagramma…",
      rows: 3,
    });
    this.labInput.set_auto_grow(3, 7);
    this.labInput.on("change", (_e, cx) => {
      this.labText = this.labInput.value();
      cx.notify();
    });

    this.labKeyInput = InputState.new({ placeholder: "Parola chiave opzionale…" });
    this.labKeyInput.on("change", (_e, cx) => {
      this.labKey = this.labKeyInput.value();
      cx.notify();
    });

    cx.spawn(async (cx) => this.boot(cx));
  }

  async close() {
    this.flashTask?.cancel();
    this.clueSaveTask?.cancel();
    this.notesSaveTask?.cancel();
    this.geoSearchTask?.cancel();
    this.stopWatch();
    this.newTitleInput?.release();
    this.titleInput?.release();
    this.bodyInput?.release();
    this.fbInput?.release();
    this.vdrInput?.release();
    this.notesEditor?.release();
    this.geoQueryInput?.release();
    this.geoComuneInput?.release();
    this.geoLenInput?.release();
    this.labInput?.release();
    this.labKeyInput?.release();
  }

  stopWatch() {
    this.watchedDir = null;
    this.folderWatch?.cancel();
    this.folderWatch = null;
  }

  watchClueDir(dir, cx) {
    if (!dir || this.watchedDir === dir) return;
    this.stopWatch();
    this.watchedDir = dir;
    cx.spawn(async (cx) => {
      try {
        while (this.watchedDir === dir) {
          const fw = watchFolder(dir);
          this.folderWatch = fw;
          const changed = await fw;
          if (this.watchedDir !== dir) break;
          if (changed && changed.length > 0) {
            await this.onDiskChanged(cx);
          }
        }
      } catch {
        if (this.watchedDir === dir) this.watchedDir = null;
      }
    });
  }

  async onDiskChanged(cx) {
    if (!this.clue) return;
    try {
      const notesPath = this.clue.notes_path;
      const diskNotes = await readTextFile(notesPath).catch(() => null);
      if (diskNotes !== null && diskNotes !== this.notesSavedValue) {
        if (!this.notesDirty) {
          this.syncNotesEditor(diskNotes);
          cx.notify();
        } else {
          this.notesExternalUpdate = true;
          cx.notify();
        }
      }
      // Refresh clue metadata in case an agent added triage/files
      const res = await api.cli([
        "get",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--preview-dir",
        api.PREVIEW_DIR(),
      ]);
      if (res?.clue && res.clue.id === this.clue.id) {
        this.clue = res.clue;
        cx.notify();
      }
    } catch {
      /* ignore transient watch errors */
    }
  }

  async boot(cx) {
    this.status = "loading";
    this.error = null;
    this.harness = api.harnessDir(this.props);
    cx.notify();
    try {
      this.harness = await api.resolveHarnessDir(this.props);
      const [initRes, agentsList, healthRes] = await Promise.all([
        api.cli(["init", "--harness", this.harness]),
        knownAgents().catch(() => []),
        api.cli(["healthcheck"]).catch(() => null),
      ]);
      if (healthRes?.missing_required?.length) {
        notify({
          title: "Caccia: dipendenze mancanti",
          body: `Triage degradato: installa ${healthRes.missing_required.join(", ")} (brew install …).`,
        });
      } else if (healthRes?.missing_optional?.length) {
        notify({
          title: "Caccia: strumenti opzionali",
          body: `Triage parziale: manca ${healthRes.missing_optional.join(", ")}.`,
        });
      }
      this.info = initRes;
      this.clues = initRes.clues ?? [];
      this.installedAgents = (agentsList ?? []).filter((a) => a.installed);
      const defaultAgent =
        this.installedAgents.find(
          (a) => /^claude(-code)?$/i.test(a.key || "") || /^claude\b/i.test(a.name || ""),
        ) ?? this.installedAgents[0];
      if (defaultAgent && this.selectedAgentKeys.size === 0) {
        this.selectedAgentKeys.add(defaultAgent.key);
      }
      this.status = "ready";

      if (initRes.active_id) {
        await this.loadClue(initRes.active_id, cx);
      } else {
        this.clue = null;
        this.creating = true;
        api.setActiveClueShared(null);
      }
    } catch (e) {
      this.status = "error";
      this.error = e?.message ?? String(e);
    }
    cx.notify();
  }

  flash(msg, cx) {
    this.flashMsg = msg;
    this.flashTask?.cancel();
    this.flashTask = cx.timer.after(3500, (cx) => {
      this.flashMsg = null;
      cx.notify();
    });
    cx.notify();
  }

  syncClueInputs(clue) {
    this.syncingClue = true;
    try {
      this.titleInput.set_value(clue?.title || "");
      this.bodyInput.set_value(clue?.body || "");
      this.vdrInput.set_value(clue?.vdr || "");
    } finally {
      this.syncingClue = false;
    }
  }

  syncNotesEditor(text) {
    this.syncingNotes = true;
    try {
      this.notesSavedValue = text ?? "";
      this.notesDirty = false;
      this.notesExternalUpdate = false;
      this.notesEditor.set_value(this.notesSavedValue);
    } finally {
      this.syncingNotes = false;
    }
  }

  applyClue(clue, cx, { syncInputs = true, syncNotes = true } = {}) {
    this.clue = clue;
    this.creating = false;
    api.setActiveClueShared(clue);
    if (syncInputs) this.syncClueInputs(clue);
    if (syncNotes) this.syncNotesEditor(clue?.notes || "");
    if (clue?.dir) this.watchClueDir(clue.dir, cx);
    cx.notify();
  }

  async refreshList(cx) {
    const res = await api.cli(["list", "--harness", this.harness]);
    this.clues = res.clues ?? [];
    cx.notify();
  }

  async loadClue(id, cx) {
    if (!id) return;
    if (this.clueDirty) await this.flushClueSave(cx);
    if (this.notesDirty) await this.saveNotes(cx);

    await api.cli(["set-active", "--harness", this.harness, "--id", id]).catch(() => null);
    const res = await api.cli([
      "get",
      "--harness",
      this.harness,
      "--id",
      id,
      "--preview-dir",
      api.PREVIEW_DIR(),
    ]);
    this.applyClue(res.clue, cx);
    await this.refreshList(cx);
  }

  async createClue(cx) {
    const title = this.newTitleInput.value().trim();
    if (!title) {
      this.flash("Inserisci un titolo per l'indizio", cx);
      return;
    }
    this.busy = "create";
    cx.notify();
    try {
      const res = await api.cli([
        "create",
        "--harness",
        this.harness,
        "--title",
        title,
        "--preview-dir",
        api.PREVIEW_DIR(),
      ]);
      this.newTitleInput.set_value("");
      this.tab = "clue";
      this.applyClue(res.clue, cx);
      await this.refreshList(cx);
      this.flash(`Creato #${String(res.clue.number).padStart(2, "0")}`, cx);
    } catch (e) {
      this.flash(e.message, cx);
    } finally {
      this.busy = null;
      cx.notify();
    }
  }

  async deleteClue(id, cx) {
    try {
      const res = await api.cli(["delete", "--harness", this.harness, "--id", id]);
      this.clues = res.clues ?? [];
      this.showClueMenu = false;
      if (this.clue?.id === id) {
        this.stopWatch();
        this.clue = null;
        if (res.active_id) await this.loadClue(res.active_id, cx);
        else {
          this.creating = true;
          api.setActiveClueShared(null);
        }
      }
      this.flash("Indizio spostato nel cestino", cx);
    } catch (e) {
      this.flash(e.message, cx);
    }
    cx.notify();
  }

  scheduleClueSave(cx) {
    this.clueDirty = true;
    cx.notify();
    this.clueSaveTask?.cancel();
    this.clueSaveTask = cx.timer.after(700, (cx) => {
      cx.spawn(async (cx) => this.flushClueSave(cx));
    });
  }

  async flushClueSave(cx) {
    if (!this.clue || !this.clueDirty) return;
    this.clueSaveTask?.cancel();
    this.clueDirty = false;
    const title = this.titleInput.value().trim() || this.clue.title;
    const body = this.bodyInput.value();
    const vdr = this.vdrInput.value();
    try {
      const res = await api.cli([
        "update",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--json",
        JSON.stringify({ title, body, vdr }),
        "--retriage",
        "--preview-dir",
        api.PREVIEW_DIR(),
      ]);
      this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
      await this.refreshList(cx);
    } catch (e) {
      this.flash(e.message, cx);
    }
    cx.notify();
  }

  async toggleSolved(cx) {
    if (!this.clue) return;
    const next = this.clue.status === "solved" ? "active" : "solved";
    try {
      const res = await api.cli([
        "update",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--json",
        JSON.stringify({ status: next }),
      ]);
      this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
      await this.refreshList(cx);
      // The agent recovers the solution (chat, then Intersfacc) and asks only if neither has it.
      if (next === "solved" && !(res.clue.solution || "").trim()) {
        await this.pushUpdateToAgents("Indizio risolto", "", cx);
      }
    } catch (e) {
      this.flash(e.message, cx);
    }
  }

  async pasteClipboard(cx) {
    if (!this.clue) {
      this.flash("Crea prima un indizio", cx);
      return;
    }
    this.busy = "paste";
    cx.notify();
    try {
      const res = await api.cli([
        "paste-clipboard",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--triage",
        "--preview-dir",
        api.PREVIEW_DIR(),
      ]);
      if (res.kind === "image" || res.kind === "file") {
        this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
        this.flash(`Allegato ${res.filename} (+ triage)`, cx);
      } else if (res.kind === "text" && res.text) {
        const cur = this.bodyInput.value();
        const next = cur.trim() ? `${cur.trimEnd()}\n\n${res.text}` : res.text;
        this.bodyInput.set_value(next);
        this.clueDirty = true;
        await this.flushClueSave(cx);
        this.flash("Testo incollato e analizzato", cx);
      } else {
        this.flash("Clipboard vuota", cx);
      }
    } catch (e) {
      this.flash(e.message, cx);
    } finally {
      this.busy = null;
      cx.notify();
    }
  }

  async pickAndAddFiles(cx) {
    if (!this.clue) return;
    try {
      const picked = await pickFiles({ prompt: "Allega all'indizio", multiple: true });
      if (!picked || !picked.length) return;
      this.busy = "files";
      cx.notify();
      const res = await api.cli([
        "add-files",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--triage",
        "--preview-dir",
        api.PREVIEW_DIR(),
        "--files",
        ...picked,
      ]);
      this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
      this.flash(`Aggiunti ${res.added.length} file`, cx);
    } catch (e) {
      this.flash(e.message, cx);
    } finally {
      this.busy = null;
      cx.notify();
    }
  }

  async addHintOrFeedback(cx, sendNow = false) {
    if (!this.clue) return;
    const text = this.fbInput.value().trim();
    if (!text) {
      if (sendNow) await this.pushUpdateToAgents("Aggiornamento indizio", "", cx);
      return;
    }
    const patch = {};
    const at = new Date().toISOString();
    let label = "Hint umano";
    if (this.fbKind === "aiuto") {
      const nextNum = (this.clue.hints?.length ?? 0) + 1;
      label = `Aiuto ${nextNum}`;
      patch.hints = [...(this.clue.hints ?? []), { kind: label, text, at }];
    } else {
      patch.human_hints = [...(this.clue.human_hints ?? []), { text, at }];
    }
    try {
      const res = await api.cli([
        "update",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--json",
        JSON.stringify(patch),
      ]);
      this.fbInput.set_value("");
      this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
      if (sendNow) await this.pushUpdateToAgents(label, text, cx);
      else this.flash(`${label} salvato in indizio.md`, cx);
    } catch (e) {
      this.flash(e.message, cx);
    }
  }

  async removeHintOrAiuto(collection, index, cx) {
    if (!this.clue) return;
    const cur = [...(this.clue[collection] ?? [])];
    if (index < 0 || index >= cur.length) return;
    cur.splice(index, 1);
    if (collection === "hints") {
      cur.forEach((h, idx) => {
        h.kind = `Aiuto ${idx + 1}`;
      });
    }
    try {
      const res = await api.cli([
        "update",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--json",
        JSON.stringify({ [collection]: cur }),
      ]);
      this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
      this.flash("Voce rimossa", cx);
    } catch (e) {
      this.flash(e.message, cx);
    }
  }

  // --- PolloGPT import ---------------------------------------------------------------------------

  async importPollo(cx) {
    if (this.busy) {
      this.flash("Attendi la fine dell'operazione in corso", cx);
      return;
    }
    this.busy = "pollo";
    this.importPending = null;
    this.importDone = null;
    cx.notify();
    try {
      if (this.clueDirty) await this.flushClueSave(cx);
      const res = await api.cli(
        ["pollogpt-fetch", "--harness", this.harness, "--staging-dir", api.POLLO_STAGING_DIR()],
        595000,
      );
      if (res.match.needs_confirm) this.importPending = res;
      else await this.applyPollo(res, res.match.id, cx);
    } catch (e) {
      this.flash(e.message, cx);
      notify({ title: "Import PolloGPT non riuscito", body: e.message });
    } finally {
      this.busy = null;
      cx.notify();
    }
  }

  async confirmPollo(targetId, cx) {
    const res = this.importPending;
    if (!res || this.busy) return;
    this.importPending = null;
    this.busy = "pollo";
    cx.notify();
    try {
      await this.applyPollo(res, targetId, cx);
    } catch (e) {
      this.flash(e.message, cx);
    } finally {
      this.busy = null;
      cx.notify();
    }
  }

  // targetId null creates a new clue.
  async applyPollo(res, targetId, cx) {
    // The fetch can take minutes: save whatever was typed meanwhile first.
    if (this.clueDirty) await this.flushClueSave(cx);
    if (this.notesDirty) await this.saveNotes(cx);
    const out = await api.cli(
      [
        "pollogpt-apply",
        "--harness",
        this.harness,
        "--staged",
        res.staged,
        ...(targetId ? ["--id", targetId] : []),
        "--preview-dir",
        api.PREVIEW_DIR(),
      ],
      180000,
    );
    const d = out.delta;
    const parts = [
      d.body && "traccia aggiornata",
      d.aiuti.length && `aiuti nuovi: ${d.aiuti.length}`,
      d.vdr.length && `V.D.R. evidenziati: ${d.vdr.length}`,
      d.note.length && `note di squadra: ${d.note.length}`,
      d.allegati.length && `allegati letti: ${d.allegati.length}`,
    ].filter(Boolean);
    const warnings = [...out.warnings];
    if (d.non_letti.length) warnings.push(`Da aggiungere a mano con «File…»: ${d.non_letti.join(", ")}`);
    this.tab = "clue";
    this.applyClue(out.clue, cx);
    this.importDone = {
      clueId: out.clue.id,
      changed: parts.length > 0,
      summary: parts.length ? `Importato — ${parts.join(", ")}.` : "Nessuna novità da PolloGPT.",
      calls: out.calls,
      solved: out.solved,
      warnings,
    };
    await this.refreshList(cx);
  }

  async pushImportToAgents(cx) {
    const done = this.importDone;
    if (done) await this.pushUpdateToAgents("Import PolloGPT", done.summary, cx);
  }

  async pushVdrToAgent(cx) {
    if (!this.clue) return;
    if (this.clueDirty) await this.flushClueSave(cx);
    const vdrText = this.vdrInput.value().trim();
    await this.pushUpdateToAgents("V.D.R. Validato", vdrText, cx);
  }

  async runTriage(cx) {
    if (!this.clue) return;
    this.busy = "triage";
    cx.notify();
    try {
      if (this.clueDirty) await this.flushClueSave(cx);
      const res = await api.cli([
        "triage",
        "--harness",
        this.harness,
        "--id",
        this.clue.id,
        "--preview-dir",
        api.PREVIEW_DIR(),
      ]);
      this.applyClue(res.clue, cx, { syncInputs: false, syncNotes: false });
      this.flash("Triage completato", cx);
    } catch (e) {
      this.flash(e.message, cx);
    } finally {
      this.busy = null;
      cx.notify();
    }
  }

  // --- Notes (scratchpad) ------------------------------------------------------------------------

  insertNoteSnippet(snippet, cx) {
    const cur = this.notesEditor.value();
    this.notesEditor.set_value(cur + snippet);
    this.notesDirty = true;
    if (this.clue) {
      this.notesSaveTask?.cancel();
      this.notesSaveTask = cx.timer.after(600, (cx) => {
        cx.spawn(async (cx) => this.saveNotes(cx));
      });
    }
    cx.notify();
  }

  async saveNotes(cx) {
    if (!this.clue) return;
    this.notesSaveTask?.cancel();
    const nextVal = this.notesEditor.value();
    const notesPath = this.clue.notes_path;
    try {
      try {
        await writeTextFile(notesPath, nextVal, this.notesSavedValue);
      } catch {
        await writeTextFile(notesPath, nextVal, null);
      }
      this.notesSavedValue = nextVal;
      this.notesDirty = false;
      this.notesExternalUpdate = false;
      this.flash("Appunti salvati", cx);
    } catch (e) {
      this.flash(e.message, cx);
    }
    cx.notify();
  }

  async reloadNotesFromDisk(cx) {
    if (!this.clue) return;
    const txt = await readTextFile(this.clue.notes_path).catch(() => null);
    if (txt !== null) {
      this.syncNotesEditor(txt);
      this.flash("Appunti ricaricati da disco", cx);
    }
    cx.notify();
  }

  async pushNotesToAgent(cx) {
    if (this.notesDirty) await this.saveNotes(cx);
    await this.pushUpdateToAgents("Appunti aggiornati", "Controlla le ultime note in notes.md.", cx);
  }

  // --- Agent Orchestration -----------------------------------------------------------------------

  activeAgents() {
    return api.clueAgents(this.clue, this.harness);
  }

  toggleAgentSelection(key, cx) {
    if (this.selectedAgentKeys.has(key)) this.selectedAgentKeys.delete(key);
    else this.selectedAgentKeys.add(key);
    cx.notify();
  }

  selectedAgents() {
    return this.installedAgents.filter((a) => this.selectedAgentKeys.has(a.key));
  }

  async startAgents(agentsList, cx) {
    if (!this.clue) {
      this.flash("Crea prima un indizio", cx);
      return;
    }
    if (!agentsList || !agentsList.length) {
      this.flash("Seleziona almeno un agente", cx);
      return;
    }
    if (this.clueDirty) await this.flushClueSave(cx);
    if (this.notesDirty) await this.saveNotes(cx);
    this.showAgentMenu = false;
    if (agentsList.length === 1) {
      await api.launchAgentTab(agentsList[0], this.clue, this.harness, cx);
      this.flash(`Avviato ${agentsList[0].name}`, cx);
    } else {
      await api.launchSplitAgents(agentsList, this.clue, this.harness, cx);
      this.flash(`Split Start (${agentsList.length} agenti)`, cx);
    }
    cx.notify();
  }

  async pushUpdateToAgents(kind, content, cx) {
    if (!this.clue) return;
    if (this.clueDirty) await this.flushClueSave(cx);
    const list = this.activeAgents();
    if (!list.length) {
      this.flash("Nessun agente attivo per questo indizio", cx);
      return;
    }
    const msg = api.buildUpdatePrompt(kind, content, this.clue);
    const target = list.find((a) => a.focused) ?? list[0];
    await api.sendToAgent(target.address, msg, cx);
    notify({
      title: "Update incollato all'agente",
      body: `Incollato in ${target.program?.name || "Agente"}: premi Invio nel terminale per inviare.`,
      level: "info",
      timeout: 4500,
    });
    this.flash(`Incollato in ${target.program?.name || "Agente"}`, cx);
  }

  // --- Geo & CAI ---------------------------------------------------------------------------------

  scheduleGeoSearch(cx) {
    this.geoSearchTask?.cancel();
    this.geoSearchTask = cx.timer.after(180, (cx) => {
      cx.spawn(async (cx) => this.runGeoSearch(cx));
    });
  }

  async runGeoSearch(cx) {
    const q = this.geoQueryInput.value().trim();
    const com = this.geoComuneInput.value().trim();
    const lenRaw = this.geoLenInput.value().trim();
    const len = /^\d+$/.test(lenRaw) ? Number(lenRaw) : null;

    if (!q && !com && !this.geoCategory && !len) {
      this.geoResults = [];
      this.geoTotal = 0;
      this.geoError = null;
      cx.notify();
      return;
    }

    const seq = ++this.geoSeq;
    this.busy = "geo";
    this.geoError = null;
    cx.notify();

    const args = ["geo", "--harness", this.harness, "--mode", this.geoMode, "--limit", "60"];
    if (q) args.push("--query", q);
    if (this.geoCategory) args.push("--category", this.geoCategory);
    if (com) args.push("--comune", com);
    if (len) args.push("--length", String(len));

    try {
      const res = await api.cli(args);
      if (seq !== this.geoSeq) return;
      this.geoResults = res.results ?? [];
      this.geoTotal = res.total ?? this.geoResults.length;
    } catch (e) {
      if (seq !== this.geoSeq) return;
      this.geoError = e.message;
      this.geoResults = [];
      this.geoTotal = 0;
    } finally {
      if (seq === this.geoSeq) this.busy = null;
      cx.notify();
    }
  }

  async selectGeoResult(item, cx) {
    this.geoSelected = item;
    this.geoTile = null;
    cx.notify();

    try {
      const args = ["tile-lookup", "--harness", this.harness, "--preview-dir", api.PREVIEW_DIR()];
      if (item.cai_tiles?.length) {
        args.push("--tile", item.cai_tiles[0]);
      } else if (item.lat != null && item.lon != null) {
        args.push("--lat", String(item.lat), "--lon", String(item.lon));
      } else {
        return;
      }
      const res = await api.cli(args);
      if (res.tiles?.length) {
        this.geoTile = res.tiles[0];
      }
    } catch {
      this.geoTile = null;
    }
    cx.notify();
  }

  sendTextToGeo(text, mode, cx) {
    this.tab = "geo";
    this.geoMode = mode || "search";
    this.geoQueryInput.set_value(text);
    cx.spawn(async (cx) => this.runGeoSearch(cx));
    cx.notify();
  }

  // --- Shared Actions ----------------------------------------------------------------------------

  async handleAction(act, cx) {
    if (this.status !== "ready") return;
    if (act.type === "new") {
      this.tab = "clue";
      this.creating = true;
      cx.notify();
    } else if (act.type === "paste") {
      this.tab = "clue";
      await this.pasteClipboard(cx);
    } else if (act.type === "pollogpt") {
      this.tab = "clue";
      await this.importPollo(cx);
    } else if (act.type === "geo") {
      this.tab = "geo";
      cx.notify();
    } else if (act.type === "lab") {
      this.tab = "lab";
      cx.notify();
    } else if (act.type === "launch") {
      this.showAgentMenu = true;
      this.showClueMenu = false;
      cx.notify();
    }
  }

  // --- Render ------------------------------------------------------------------------------------

  render(cx) {
    const act = api.readAction();
    if (act && act.ts > this.lastActionTs) {
      this.lastActionTs = act.ts;
      cx.spawn(async (cx) => this.handleAction(act, cx));
    }

    const t = theme();
    const root = v_flex()
      .id("caccia-panel")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .text_color(t.foreground)
      .text_size(13);

    if (this.status !== "ready") return root.child(this.renderSetup(t));

    return root
      .child(this.renderHeader(t))
      .when(this.showClueMenu, (el) => el.child(this.renderClueMenu(t)))
      .when(this.showAgentMenu, (el) => el.child(this.renderAgentMenu(t)))
      .child(this.renderTabBar(t))
      .child(this.renderTabBody(t))
      .when(Boolean(this.flashMsg), (el) =>
        el.child(
          div()
            .px(12)
            .py(5)
            .border_t(1)
            .border_color(t.border)
            .bg(t.chrome)
            .text_size(11.5)
            .text_color(t.accent)
            .child(this.flashMsg),
        ),
      );
  }

  renderSetup(t) {
    const box = v_flex().size_full().p(20).gap(12).items_center().justify_center();
    if (this.status === "loading") {
      return box
        .child(svg("mods/workspace-chrome/spinner.svg").size(18).text_color(t.dim).spin(900))
        .child(div().text_color(t.muted).child("Caricamento Caccia al Tesoro…"));
    }
    return box
      .child(svg("mods/caccia/compass.svg").size(22).text_color(t.blocked))
      .child(div().text_size(12.5).text_color(t.blocked).child(this.error || "Errore inizializzazione"))
      .child(
        div()
          .text_size(11.5)
          .text_color(t.dim)
          .child(`Cartella attesa: ${this.harness} (configurabile con prop "harness")`),
      )
      .child(
        h_flex()
          .id("caccia-retry")
          .h(26)
          .px(12)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .bg(t.raised)
          .hover((s) => s.bg(t.hover))
          .text_size(12)
          .on_click((_e, cx) => {
            cx.spawn(async (cx) => this.boot(cx));
          })
          .child("Riprova"),
      );
  }

  renderHeader(t) {
    const clue = this.clue;
    const activeAgs = this.activeAgents();
    const label = clue
      ? `#${String(clue.number ?? 0).padStart(2, "0")} ${clue.title}`
      : "Nessun indizio";

    return v_flex()
      .px(10)
      .pt(9)
      .pb(7)
      .gap(6)
      .border_b(1)
      .border_color(t.border)
      .bg(t.chrome)
      // Top row: Clue selector + New + Launch AI
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(
            h_flex()
              .id("caccia-clue-switcher")
              .flex_1()
              .min_w(0)
              .h(26)
              .px(8)
              .gap(6)
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .bg(t.surface)
              .border_1()
              .border_color(this.showClueMenu ? t.accent : t.border)
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => {
                this.showClueMenu = !this.showClueMenu;
                this.showAgentMenu = false;
                cx.notify();
              })
              .child(svg("mods/caccia/compass.svg").size(13).text_color(clue ? t.accent : t.muted))
              .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(12.5).child(label))
              .child(div().text_size(10).text_color(t.dim).child("▾")),
          )
          .child(
            h_flex()
              .id("caccia-hdr-new")
              .h(26)
              .px(7)
              .gap(4)
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .bg(t.raised)
              .hover((s) => s.bg(t.hover))
              .text_size(11.5)
              .on_click((_e, cx) => {
                this.creating = !this.creating;
                this.tab = "clue";
                this.showClueMenu = false;
                cx.notify();
              })
              .child(svg("mods/caccia/plus.svg").size(12))
              .child("Nuovo"),
          )
          .child(
            h_flex()
              .id("caccia-hdr-launch")
              .h(26)
              .px(8)
              .gap(4)
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .text_size(11.5)
              .font_semibold()
              .on_click((_e, cx) => {
                this.showAgentMenu = !this.showAgentMenu;
                this.showClueMenu = false;
                cx.notify();
              })
              .child("▶ IA"),
          ),
      )
      // Live agent chips for current clue
      .when(activeAgs.length > 0, (el) =>
        el.child(
          h_flex()
            .gap(4)
            .flex_wrap()
            .items_center()
            .child(div().text_size(10.5).text_color(t.dim).child("Agenti:"))
            .children(
              activeAgs.map((ag, i) => {
                const dotColor =
                  ag.status === "working"
                    ? t.working
                    : ag.status === "blocked"
                      ? t.blocked
                      : ag.status === "done"
                        ? t.done
                        : t.idle;
                return h_flex()
                  .id(`caccia-ag-chip-${i}`)
                  .h(20)
                  .px(7)
                  .gap(5)
                  .items_center()
                  .rounded(5)
                  .cursor_pointer()
                  .bg(ag.focused ? t.selected : t.raised)
                  .hover((s) => s.bg(t.hover))
                  .text_size(11)
                  .on_click(() => run("agent.focus", { terminal: ag.address }))
                  .child(div().size(6).rounded(3).bg(dotColor))
                  .child(ag.program?.name || ag.app || "Agente");
              }),
            ),
        ),
      );
  }

  renderClueMenu(t) {
    return v_flex()
      .p(6)
      .gap(3)
      .border_b(1)
      .border_color(t.border)
      .bg(t.surface)
      .when(this.clues.length === 0, (el) =>
        el.child(div().p(6).text_size(11.5).text_color(t.dim).child("Nessun indizio salvato.")),
      )
      .children(
        this.clues.slice(0, 15).map((c, i) => {
          const isCur = this.clue?.id === c.id;
          return h_flex()
            .id(`caccia-cmenu-${i}`)
            .px(8)
            .py(5)
            .gap(6)
            .items_center()
            .rounded(5)
            .cursor_pointer()
            .bg(isCur ? t.selected : t.surface)
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => {
              this.showClueMenu = false;
              cx.spawn(async (cx) => this.loadClue(c.id, cx));
            })
            .child(
              div()
                .size(6)
                .rounded(3)
                .bg(c.status === "solved" ? t.done : t.accent),
            )
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(12)
                .child(`#${String(c.number ?? 0).padStart(2, "0")} ${c.title}`),
            )
            .child(
              div()
                .id(`caccia-cdel-${i}`)
                .size(20)
                .rounded(4)
                .flex()
                .items_center()
                .justify_center()
                .hover((s) => s.bg(t.raised))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  cx.spawn(async (cx) => this.deleteClue(c.id, cx));
                })
                .child(svg("mods/caccia/trash.svg").size(11).text_color(t.dim)),
            );
        }),
      );
  }

  renderAgentMenu(t) {
    const chosen = this.selectedAgents();
    return v_flex()
      .p(8)
      .gap(7)
      .border_b(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(
        h_flex()
          .justify_between()
          .items_center()
          .child(div().text_size(11).font_semibold().text_color(t.muted).child("SELEZIONA AGENTI SU CACCIA-HARNESS"))
          .child(
            div()
              .id("caccia-amenu-close")
              .px(5)
              .cursor_pointer()
              .text_size(11)
              .text_color(t.dim)
              .on_click((_e, cx) => {
                this.showAgentMenu = false;
                cx.notify();
              })
              .child("✕"),
          ),
      )
      .when(this.installedAgents.length === 0, (el) =>
        el.child(
          div()
            .text_size(11.5)
            .text_color(t.dim)
            .child("Nessun agente configurato/installato trovato in programs.json."),
        ),
      )
      .when(this.installedAgents.length > 0, (el) =>
        el
          .child(
            h_flex()
              .gap(5)
              .flex_wrap()
              .children(
                this.installedAgents.map((ag, i) => {
                  const selected = this.selectedAgentKeys.has(ag.key);
                  return h_flex()
                    .id(`caccia-pick-ag-${i}`)
                    .h(24)
                    .px(8)
                    .gap(5)
                    .items_center()
                    .rounded(5)
                    .cursor_pointer()
                    .border_1()
                    .border_color(selected ? t.accent : t.border)
                    .bg(selected ? t.selected : t.raised)
                    .text_color(selected ? t.foreground : t.muted)
                    .hover((s) => s.bg(t.hover))
                    .text_size(11.5)
                    .on_click((_e, cx) => this.toggleAgentSelection(ag.key, cx))
                    .when(selected, (b) => b.child(div().text_size(11).font_semibold().text_color(t.accent).child("✓")))
                    .when(!selected, (b) => b.child(svg("mods/caccia/spark.svg").size(11).text_color(t.dim)))
                    .child(ag.name);
                }),
              ),
          )
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .justify_end()
              .when(chosen.length === 0, (row) =>
                row.child(
                  div()
                    .h(24)
                    .px(8)
                    .flex()
                    .items_center()
                    .rounded(5)
                    .bg(t.raised)
                    .text_size(11)
                    .text_color(t.dim)
                    .child("Seleziona almeno un agente"),
                ),
              )
              .when(chosen.length === 1, (row) =>
                row
                  .child(
                    h_flex()
                      .id("caccia-launch-split2")
                      .h(24)
                      .px(8)
                      .items_center()
                      .rounded(5)
                      .cursor_pointer()
                      .bg(t.raised)
                      .text_color(t.accent)
                      .hover((s) => s.bg(t.hover))
                      .text_size(11.5)
                      .on_click((_e, cx) => {
                        cx.spawn(async (cx) => this.startAgents([chosen[0], chosen[0]], cx));
                      })
                      .child("Split ×2"),
                  )
                  .child(
                    h_flex()
                      .id("caccia-launch-go")
                      .h(24)
                      .px(10)
                      .items_center()
                      .rounded(5)
                      .cursor_pointer()
                      .bg(t.solid)
                      .text_color(t.solid_foreground)
                      .text_size(11.5)
                      .font_semibold()
                      .on_click((_e, cx) => {
                        cx.spawn(async (cx) => this.startAgents(chosen, cx));
                      })
                      .child("▶ Vai"),
                  ),
              )
              .when(chosen.length >= 2, (row) =>
                row.child(
                  h_flex()
                    .id("caccia-launch-go")
                    .h(24)
                    .px(10)
                    .items_center()
                    .rounded(5)
                    .cursor_pointer()
                    .bg(t.solid)
                    .text_color(t.solid_foreground)
                    .text_size(11.5)
                    .font_semibold()
                    .on_click((_e, cx) => {
                      cx.spawn(async (cx) => this.startAgents(chosen, cx));
                    })
                    .child(`Split Start (${chosen.length})`),
                ),
              ),
          ),
      );
  }

  renderTabBar(t) {
    return h_flex()
      .px(8)
      .py(6)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .w_full()
          .gap(2)
          .p(2)
          .rounded(7)
          .bg(t.raised)
          .children(
            TABS.map((x) => {
              const on = this.tab === x.id;
              return h_flex()
                .id(`caccia-tab-${x.id}`)
                .flex_1()
                .h(22)
                .items_center()
                .justify_center()
                .rounded(5)
                .cursor_pointer()
                .text_size(11.5)
                .bg(on ? t.background : t.raised)
                .text_color(on ? t.foreground : t.muted)
                .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
                .on_click((_e, cx) => {
                  this.tab = x.id;
                  cx.notify();
                })
                .child(x.label);
            }),
          ),
      );
  }

  renderTabBody(t) {
    if (this.tab === "notes") return renderNotesTab(this, t);
    if (this.tab === "geo") return renderGeoTab(this, t);
    if (this.tab === "lab") return renderLabTab(this, t);
    return v_flex()
      .id("caccia-clue-scroll")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .child(renderClueTab(this, t));
  }
}
