// Il pannello TeleTune, accanto a Files e Changes: mini player in alto, ricerca, e tre schede:
//   Libreria  brani offline e cloud del daemon (ricerca del daemon, la stessa di TeleTune Desktop)
//   Playlist  le playlist salvate; un clic le apre, "Riproduci" le mette in coda
//   Telegram  ricerca di brani nuovi tramite il bot (@vkmusbot): Invio manda la ricerca, un clic scarica e suona
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, checking, run } from "herdr";

import * as api from "./api.js";

const TABS = [
  { id: "library", label: "Libreria" },
  { id: "playlists", label: "Playlist" },
  { id: "telegram", label: "Telegram" },
];

// Una risposta del bot: righe "1. Artista – Titolo 3:55 3.6M 128k" e pulsanti "1".."8", più ⬅️ / ➡️ per le pagine.
function parseBot(msg) {
  const text = msg.text ?? "";
  const lines = text.split("\n");
  const buttons = (msg.buttons ?? []).flat().filter((b) => b?.dataB64);
  const results = [];
  for (const line of lines) {
    const m = /^\s*(\d+)\.\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const button = buttons.find((b) => b.text.trim() === m[1]);
    if (!button) continue;
    let rest = m[2];
    let meta = "";
    const mm = /^(.*?)\s+(\d+:\d{2}(?::\d{2})?)\s+(.*)$/.exec(rest);
    if (mm) {
      rest = mm[1];
      const kbps = mm[3].split(/\s+/).find((x) => /^\d+k$/i.test(x));
      meta = kbps ? `${mm[2]} · ${kbps}` : mm[2];
    }
    const parts = rest.split(/\s+[–—-]\s+/);
    const artist = parts.length > 1 ? parts[0] : "";
    const title = parts.length > 1 ? parts.slice(1).join(" – ") : rest;
    results.push({ n: m[1], artist, title, meta, button });
  }
  const header = lines.map((l) => l.trim()).find((l) => /^(Risultati|Results)\b/i.test(l)) ?? "";
  const prev = buttons.find((b) => b.text.startsWith("⬅"));
  const next = buttons.find((b) => b.text.startsWith("➡"));
  return { results, header, prev, next, text };
}

export class Panel {
  init(props, cx) {
    this.props = props;
    this.status = "starting"; // starting | ready | error
    this.error = null;
    this.st = null; // DaemonState
    this.tab = "library";
    this.query = "";
    this.tracks = [];
    this.all = [];
    this.playlists = [];
    this.openPl = null;
    this.bot = { status: "idle" };
    this.botSeq = 0;
    this.pending = null; // numero del risultato del bot che si sta scaricando
    this.flash = null;
    this.flashTask = null;
    this.ticks = 0;
    if (checking()) return;

    this.search = InputState.new({ placeholder: "Cerca brani, artisti, album…" });
    this.search.on("change", (_e, cx) => {
      const value = this.search.value();
      this.query = value;
      if (this.tab !== "library") return;
      cx.spawn(async (cx) => {
        await cx.sleep(220);
        if (this.query === value) await this.loadTracks(cx);
      });
    });
    this.search.on("submit", (_e, cx) => { cx.spawn(async (cx) => this.submit(cx)); });

    cx.spawn(async (cx) => this.boot(cx));

    // Lo stato del player serve solo a pannello visibile: ogni secondo mentre suona, altrimenti ogni 3.
    cx.timer.every(1000, (cx) => {
      if (this.status !== "ready" || !api.panelShown(this.props)) return;
      this.ticks++;
      if (!this.st?.player?.isPlaying && this.ticks % 3 !== 0) return;
      cx.spawn(async (cx) => this.loadState(cx));
    });
  }

  async close() {
    this.search?.release();
  }

  async boot(cx) {
    this.status = "starting";
    this.error = null;
    cx.notify();
    try {
      await api.ensureDaemon(this.props, cx);
      this.status = "ready";
      await this.loadState(cx);
      await this.loadTracks(cx);
    } catch (e) {
      this.status = "error";
      this.error = e?.message ?? String(e);
    }
    cx.notify();
  }

  async loadState(cx) {
    try {
      this.st = await api.api("/api/state");
    } catch {
      // il daemon è sparito (chiuso da fuori): si riparte al prossimo clic su "Riprova"
      this.status = "error";
      this.error = "Il daemon di TeleTune non risponde più.";
    }
    cx.notify();
  }

  async loadTracks(cx) {
    try {
      const q = this.query.trim();
      this.tracks = (await api.api(`/api/tracks?scope=all${q ? `&q=${encodeURIComponent(q)}` : ""}`)) ?? [];
    } catch (e) {
      this.say(e.message, cx);
    }
    cx.notify();
  }

  async loadPlaylists(cx) {
    try {
      const [pls, all] = await Promise.all([api.api("/api/playlists"), api.api("/api/tracks?scope=all")]);
      this.playlists = pls ?? [];
      this.all = all ?? [];
      if (this.openPl) this.openPl = this.playlists.find((p) => p.id === this.openPl.id) ?? null;
    } catch (e) {
      this.say(e.message, cx);
    }
    cx.notify();
  }

  say(message, cx) {
    this.flash = message;
    this.flashTask?.cancel();
    this.flashTask = cx.timer.after(5000, (cx) => { this.flash = null; cx.notify(); });
    cx.notify();
  }

  setTab(id, cx) {
    this.tab = id;
    if (id === "library") cx.spawn(async (cx) => this.loadTracks(cx));
    if (id === "playlists") cx.spawn(async (cx) => this.loadPlaylists(cx));
    cx.notify();
  }

  async submit(cx) {
    const q = this.query.trim();
    if (this.tab === "telegram" || (this.tab === "library" && q && this.tracks.length === 0)) {
      await this.botSearch(q, cx);
    } else if (this.tab === "library" && this.tracks.length) {
      await this.play(this.tracks[0].localId, this.tracks.map((x) => x.localId), cx);
    }
  }

  // --- player ----------------------------------------------------------------------------------

  async player(path, body, cx) {
    try {
      const snap = await api.api(`/api/player/${path}`, body ?? {});
      if (snap && this.st) this.st = { ...this.st, player: snap };
    } catch (e) {
      this.say(e.message, cx);
    }
    cx.notify();
  }

  play(localId, queue, cx) {
    return this.player("play", { localId, queue }, cx);
  }

  currentId() {
    return this.st?.player?.currentTrack?.localId ?? null;
  }

  // --- Telegram (bot) --------------------------------------------------------------------------

  async botSearch(q, cx) {
    if (!q) {
      this.tab = "telegram";
      cx.notify();
      return;
    }
    if (this.st?.telegram?.authState !== "ready") {
      this.tab = "telegram";
      cx.notify();
      return;
    }
    const seq = ++this.botSeq;
    this.tab = "telegram";
    this.bot = { status: "waiting", query: q };
    cx.notify();
    try {
      const before = (await api.api("/api/bot/messages")) ?? [];
      const maxId = before.reduce((m, x) => Math.max(m, x.messageId ?? 0), 0);
      await api.api("/api/bot/send", { text: q });
      for (let i = 0; i < 40; i++) {
        await cx.sleep(500);
        if (seq !== this.botSeq) return;
        const msgs = (await api.api("/api/bot/messages")) ?? [];
        const replies = msgs.filter((m) => !m.isOutgoing && (m.messageId ?? 0) > maxId);
        const list = replies.find((m) => (m.buttons ?? []).length && /^\s*\d+\./m.test(m.text ?? ""));
        if (list) {
          this.bot = { status: "ready", query: q, messageId: list.messageId, ...parseBot(list) };
          cx.notify();
          return;
        }
        const other = replies.find((m) => (m.text ?? "").trim());
        if (other && i >= 8) {
          this.bot = { status: "empty", query: q, text: other.text.trim() };
          cx.notify();
          return;
        }
      }
      this.bot = { status: "error", query: q, error: "Il bot non ha risposto in tempo." };
    } catch (e) {
      if (seq === this.botSeq) this.bot = { status: "error", query: q, error: e?.message ?? String(e) };
    }
    cx.notify();
  }

  async botPage(button, cx) {
    const { messageId, text, query } = this.bot;
    const seq = ++this.botSeq;
    this.bot = { ...this.bot, paging: true };
    cx.notify();
    try {
      await api.api("/api/bot/callback", { messageId, dataB64: button.dataB64 });
      for (let i = 0; i < 20; i++) {
        await cx.sleep(400);
        if (seq !== this.botSeq) return;
        const msg = ((await api.api("/api/bot/messages")) ?? []).find((m) => m.messageId === messageId);
        if (msg && msg.text !== text) {
          this.bot = { status: "ready", query, messageId, ...parseBot(msg) };
          cx.notify();
          return;
        }
      }
      this.bot = { ...this.bot, paging: false };
    } catch (e) {
      this.bot = { ...this.bot, paging: false };
      this.say(e.message, cx);
    }
    cx.notify();
  }

  // Un risultato del bot: il bot manda l'audio in chat, il daemon lo vede come nuovo brano cloud e lo si suona.
  async pickResult(r, cx) {
    if (this.pending) return;
    this.pending = r.n;
    cx.notify();
    try {
      const before = new Set(((await api.api("/api/tracks?scope=cloud")) ?? []).map((x) => x.localId));
      await api.api("/api/bot/callback", { messageId: this.bot.messageId, dataB64: r.button.dataB64 });
      let found = null;
      for (let i = 0; i < 60 && !found; i++) {
        await cx.sleep(500);
        found = ((await api.api("/api/tracks?scope=cloud")) ?? []).find((x) => !before.has(x.localId)) ?? null;
      }
      if (found) await this.play(found.localId, [found.localId], cx);
      else this.say("Il brano non è arrivato dal bot: riprova tra poco.", cx);
    } catch (e) {
      this.say(e?.message ?? String(e), cx);
    }
    this.pending = null;
    cx.notify();
  }

  async login(cx) {
    const cli = await api.resolveCli(this.props);
    if (!cli) return this.say(`TeleTune CLI non installata. ${api.INSTALL_HINT}`, cx);
    run("tab.new", { name: "TeleTune: accesso", folder: cli.cwd, argv: [cli.bin, "auth"] });
  }

  // --- disegno ---------------------------------------------------------------------------------

  render(_cx) {
    const t = theme();
    const root = v_flex().id("teletune").size_full().min_h(0).rounded(10).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13);
    if (this.status !== "ready") return root.child(this.renderSetup(t));
    return root
      .child(this.renderPlayer(t))
      .child(this.renderSearch(t))
      .child(v_flex().id("tt-body").flex_1().min_h(0).overflow_y_scrollbar().py(4).child(this.renderBody(t)))
      .when(Boolean(this.flash), (el) =>
        el.child(div().px(12).py(6).border_t(1).border_color(t.border).text_size(12).text_color(t.blocked).child(this.flash)));
  }

  renderSetup(t) {
    const box = v_flex().size_full().p(20).gap(12).items_center().justify_center();
    if (this.status === "starting") {
      return box
        .child(svg("mods/workspace-chrome/spinner.svg").size(18).text_color(t.dim).spin(900))
        .child(div().text_color(t.muted).child("Avvio di TeleTune…"));
    }
    return box
      .child(svg("mods/teletune/music.svg").size(22).text_color(t.dim))
      .child(div().text_color(t.blocked).text_size(12.5).child(this.error ?? "Errore"))
      .child(div().text_size(12).text_color(t.dim)
        .child(`Cercata in ${api.binPath(this.props)} (prop "cli" per cambiare cartella) e nel PATH.`))
      .child(this.textButton(t, "tt-retry", "Riprova", (_e, cx) => { cx.spawn(async (cx) => this.boot(cx)); }));
  }

  iconButton(t, id, icon, onClick, { size = 14, box = 28, active = false, solid = false } = {}) {
    return h_flex().id(id).size(box).flex_none().items_center().justify_center().rounded(box / 2).cursor_pointer()
      .when(solid, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!solid, (el) => el.text_color(active ? t.accent : t.muted).hover((s) => s.bg(t.hover).text_color(active ? t.accent : t.foreground)))
      .on_click(onClick)
      .child(svg(icon).size(size));
  }

  textButton(t, id, label, onClick) {
    return h_flex().id(id).h(24).px(10).items_center().rounded(6).cursor_pointer().text_size(12)
      .bg(t.raised).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click(onClick)
      .child(label);
  }

  renderPlayer(t) {
    const p = this.st?.player ?? {};
    const tr = p.currentTrack;
    const dur = p.durationMs || (tr?.durationSeconds ?? 0) * 1000;
    const pos = Math.min(p.positionMs ?? 0, dur || Infinity);
    const pct = dur > 0 ? Math.max(0, Math.min(1, pos / dur)) : 0;
    const vol = Math.round((p.volume ?? 0) * 100);
    const repeat = p.repeatMode ?? "off";
    const act = (path, body) => (_e, cx) => { cx.spawn(async (cx) => this.player(path, body, cx)); };

    const info = tr
      ? v_flex().min_w(0).gap(1)
        .child(div().truncate().font_semibold().text_size(13.5).child(tr.title))
        .child(div().truncate().text_size(12).text_color(t.muted).child(api.artistOf(tr)))
      : v_flex().gap(1)
        .child(div().text_size(13.5).text_color(t.muted).child("Niente in riproduzione"))
        .child(div().text_size(12).text_color(t.dim).child("Scegli un brano qui sotto."));

    return v_flex().px(14).pt(12).pb(10).gap(8).border_b(1).border_color(t.border)
      .child(info)
      .when(Boolean(tr), (el) =>
        el.child(
          v_flex().gap(3)
            .child(div().w_full().h(3).rounded(2).bg(t.border)
              .child(div().h_full().rounded(2).bg(t.accent).w(`${(pct * 100).toFixed(2)}%`)))
            .child(h_flex().justify_between().text_size(11).text_color(t.dim)
              .child(api.fmtTime(pos)).child(dur ? api.fmtTime(dur) : "--:--")),
        ))
      .child(
        h_flex().items_center().justify_between()
          .child(
            h_flex().items_center().gap(2)
              .child(this.iconButton(t, "tt-shuffle", "mods/teletune/shuffle.svg", act("shuffle", {}), { size: 13, active: p.isShuffle }))
              .child(this.iconButton(t, "tt-prev", "mods/teletune/prev.svg", act("prev"), { size: 14 }))
              .child(this.iconButton(t, "tt-toggle", p.isPlaying ? "mods/teletune/pause.svg" : "mods/teletune/play.svg",
                tr ? act("toggle") : act("play", {}), { size: 14, box: 32, solid: true }))
              .child(this.iconButton(t, "tt-next", "mods/teletune/next.svg", act("next"), { size: 14 }))
              .child(
                h_flex().items_center()
                  .child(this.iconButton(t, "tt-repeat", "mods/teletune/repeat.svg", act("repeat", {}), { size: 13, active: repeat !== "off" }))
                  .when(repeat === "one", (el) => el.child(div().text_size(10).text_color(t.accent).ml(-6).child("1"))),
              ),
          )
          .child(
            h_flex().items_center().gap(1).text_size(12)
              .child(this.volumeButton(t, "tt-vol-down", "−", -0.05, vol > 0))
              .child(div().w(34).flex().justify_center().text_color(t.muted).child(vol === 0 ? "muto" : `${vol}%`))
              .child(this.volumeButton(t, "tt-vol-up", "+", 0.05, vol < 100)),
          ),
      );
  }

  volumeButton(t, id, sym, delta, enabled) {
    return div().id(id).size(20).rounded(4).flex().items_center().justify_center().text_size(14)
      .text_color(enabled ? t.muted : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.spawn(async (cx) => this.player("volume", { delta }, cx)); }))
      .child(sym);
  }

  renderSearch(t) {
    const tabs = h_flex().gap(2).p(2).rounded(7).bg(t.raised).children(TABS.map((x) => {
      const on = this.tab === x.id;
      const count = x.id === "library" && !this.query.trim() ? this.tracks.length : null;
      return h_flex().id(`tt-tab-${x.id}`).flex_1().h(22).items_center().justify_center().gap(4).rounded(5).cursor_pointer()
        .text_size(12).bg(on ? t.background : t.raised).text_color(on ? t.foreground : t.muted)
        .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
        .on_click((_e, cx) => this.setTab(x.id, cx))
        .child(x.label)
        .when(count != null && count > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(count))));
    }));
    return v_flex().px(10).pt(10).pb(8).gap(8).border_b(1).border_color(t.border)
      .child(
        h_flex().h(30).px(9).gap(7).items_center().rounded(7).border_1().border_color(t.input).bg(t.surface)
          .child(svg("mods/workspace-chrome/search.svg").size(13).text_color(t.dim))
          .child(div().flex_1().min_w(0).child(Input.new(this.search).w_full().text_size(12.5).text_color(t.foreground))),
      )
      .child(tabs);
  }

  renderBody(t) {
    if (this.tab === "playlists") return this.renderPlaylists(t);
    if (this.tab === "telegram") return this.renderTelegram(t);
    return this.renderLibrary(t);
  }

  hint(t, text, extra) {
    return v_flex().px(16).py(14).gap(10)
      .child(div().text_size(12.5).text_color(t.muted).child(text))
      .when(Boolean(extra), (el) => el.child(extra));
  }

  trackRow(t, tr, i, list, prefix) {
    const cur = this.currentId() === tr.localId;
    const queue = list.map((x) => x.localId);
    return h_flex().id(`tt-${prefix}-${i}`).mx(4).px(10).py(5).gap(9).items_center().rounded(6).cursor_pointer()
      .when(cur, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.spawn(async (cx) => this.play(tr.localId, queue, cx)); })
      .child(svg(tr.availableOffline ? "mods/teletune/disk.svg" : "mods/teletune/cloud.svg").size(12)
        .text_color(cur ? t.accent : t.dim))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_color(cur ? t.accent : t.foreground).child(tr.title))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child(api.artistOf(tr))))
      .child(div().flex_none().text_size(11.5).text_color(t.dim)
        .child(tr.durationSeconds ? api.fmtTime(tr.durationSeconds * 1000) : ""));
  }

  renderLibrary(t) {
    const q = this.query.trim();
    if (!this.tracks.length) {
      if (!q) return this.hint(t, "La libreria è vuota. Cerca un brano nella scheda Telegram.");
      return this.hint(t, `Nessun brano in libreria per «${q}».`,
        this.textButton(t, "tt-ask-bot", `Cerca «${q}» su Telegram`, (_e, cx) => { cx.spawn(async (cx) => this.botSearch(q, cx)); }));
    }
    return v_flex().children(this.tracks.map((tr, i) => this.trackRow(t, tr, i, this.tracks, "lib")));
  }

  renderPlaylists(t) {
    if (this.openPl) {
      const pl = this.openPl;
      const byId = new Map(this.all.map((x) => [x.localId, x]));
      const list = pl.trackIds.map((id) => byId.get(id)).filter(Boolean);
      return v_flex()
        .child(
          h_flex().px(10).py(6).gap(8).items_center()
            .child(h_flex().id("tt-pl-back").h(24).px(6).items_center().rounded(6).cursor_pointer().text_size(12)
              .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { this.openPl = null; cx.notify(); })
              .child("‹ Playlist"))
            .child(div().flex_1().min_w(0).truncate().font_semibold().child(`${pl.icon || "🎵"} ${pl.name}`))
            .when(list.length > 0, (el) => el.child(this.textButton(t, "tt-pl-play", "Riproduci", (_e, cx) => {
              cx.spawn(async (cx) => this.play(list[0].localId, list.map((x) => x.localId), cx));
            }))),
        )
        .when(list.length === 0, (el) => el.child(this.hint(t, "Questa playlist è vuota.")))
        .children(list.map((tr, i) => this.trackRow(t, tr, i, list, `pl-${pl.id}`)));
    }
    if (!this.playlists.length) {
      return this.hint(t, "Nessuna playlist. Si creano da TeleTune Desktop o dalla TUI (`teletune`, scheda Playlist).");
    }
    return v_flex().children(this.playlists.map((pl, i) =>
      h_flex().id(`tt-pl-${i}`).mx(4).px(10).py(7).gap(9).items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.openPl = pl; cx.notify(); })
        .child(div().flex_none().w(18).child(pl.icon || "🎵"))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().child(pl.name))
          .when(Boolean(pl.description), (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(pl.description))))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${pl.trackIds.length} brani`)),
    ));
  }

  renderTelegram(t) {
    const tg = this.st?.telegram;
    if (tg?.authState !== "ready") {
      const why = tg?.authInfo || tg?.statusMessage || "Telegram non è collegato.";
      return this.hint(t, `${why} Senza Telegram si ascolta solo la libreria offline.`,
        this.textButton(t, "tt-login", "Accedi a Telegram", (_e, cx) => { cx.spawn(async (cx) => this.login(cx)); }));
    }
    const b = this.bot;
    if (b.status === "idle") {
      return this.hint(t, `Scrivi qui sopra e premi Invio: la ricerca va al bot @${tg.botUsername || "vkmusbot"}. Un clic su un risultato lo scarica e lo suona.`);
    }
    if (b.status === "waiting") {
      return h_flex().px(16).py(14).gap(8).items_center()
        .child(svg("mods/workspace-chrome/spinner.svg").size(13).text_color(t.dim).spin(900))
        .child(div().text_size(12.5).text_color(t.muted).child(`Cerco «${b.query}» su Telegram…`));
    }
    if (b.status === "error") return this.hint(t, b.error);
    if (b.status === "empty") return this.hint(t, b.text);

    return v_flex()
      .child(
        h_flex().px(14).py(4).gap(6).items_center().text_size(11.5).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(b.header || `Risultati per «${b.query}»`))
          .when(Boolean(b.paging), (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).spin(900)))
          .when(Boolean(b.prev), (el) => el.child(this.pageButton(t, "tt-bot-prev", "‹", b.prev)))
          .when(Boolean(b.next), (el) => el.child(this.pageButton(t, "tt-bot-next", "›", b.next))),
      )
      .when(b.results.length === 0, (el) => el.child(this.hint(t, b.text || "Nessun risultato.")))
      .children(b.results.map((r, i) => {
        const busy = this.pending === r.n;
        return h_flex().id(`tt-bot-${i}`).mx(4).px(10).py(5).gap(9).items_center().rounded(6)
          .when(!this.pending, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { cx.spawn(async (cx) => this.pickResult(r, cx)); }))
          .child(busy
            ? svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.accent).spin(900)
            : div().w(12).text_size(11).text_color(t.dim).child(r.n))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_color(busy ? t.accent : t.foreground).child(r.title))
            .child(div().truncate().text_size(11.5).text_color(t.muted).child(busy ? "Scarico dal bot…" : r.artist || " ")))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(r.meta));
      }));
  }

  pageButton(t, id, label, button) {
    return div().id(id).w(22).h(20).rounded(4).flex().items_center().justify_center().text_size(14)
      .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { if (!this.bot.paging) cx.spawn(async (cx) => this.botPage(button, cx)); })
      .child(label);
  }
}
