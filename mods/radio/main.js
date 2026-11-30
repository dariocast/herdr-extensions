// Claude FM nella barra di stato: lo stesso stream che apre `/radio` di Claude Code (https://clau.de/radio,
// una diretta YouTube), riprodotto senza browser da yt-dlp + ffplay tramite player.sh.
//   { "mod": "radio" }   in un blocco della status bar, di fianco a worklog-bar.
// Clic: avvia / ferma. Rotella del mouse sopra: volume. Palette: radio.toggle, radio.louder, radio.quieter.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, theme, appHome, checking, nextCommand, notify } from "herdr";

const STEP = 5;
const WHEEL_PX = 24; // pixel di rotella per uno scatto di volume
const RESUME_MS = 5000; // chiusura e riapertura entro questo tempo (cambio layout, ricarica): riprende a suonare
const EQ = ["▂▅▃", "▃▂▆", "▅▆▂", "▆▃▅", "▃▅▂", "▂▃▆", "▅▂▃", "▆▅▃"];

function readStore(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, value); } catch { /* niente */ }
}

export default class Radio extends View {
  init(_props, cx) {
    this.script = `${appHome()}/mods/radio/player.sh`;
    this.dir = `${appHome()}/data/radio`;
    this.state = "off"; // off | resolving | playing | error | missing
    this.volume = Number(readStore("radio.volume")) || 60;
    this.wheel = 0;
    this.volumeTask = null;
    this.busy = false;
    if (checking()) return;

    cx.spawn(async (cx) => {
      await this.refresh(cx);
      const resumeAt = Number(readStore("radio.resumeAt")) || 0;
      writeStore("radio.resumeAt", "0");
      if (this.state === "off" && Date.now() - resumeAt < RESUME_MS) await this.start(cx);
    });

    // Lo stato serve solo mentre il player è acceso (si connette, suona, riprova).
    cx.timer.every(3000, (cx) => {
      if (this.state === "off" || this.state === "missing" || this.busy) return;
      cx.spawn(async (cx) => this.refresh(cx));
    });

    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "radio.toggle") await this.toggle(cx);
        else if (c === "radio.louder") this.nudge(STEP, cx);
        else if (c === "radio.quieter") this.nudge(-STEP, cx);
        cx.notify();
      }
    });
  }

  async player(args) {
    return exec("/bin/sh", [this.script, ...args], { timeout: 15000 });
  }

  async refresh(cx) {
    try {
      const r = await this.player(["status", this.dir]);
      const [state, vol] = r.stdout.trim().split(/\s+/);
      if (state) this.state = state;
      if (vol && this.volumeTask == null) this.volume = Number(vol) || this.volume;
    } catch {
      /* stato transitorio: si riprova al prossimo giro */
    }
    cx.notify();
  }

  async start(cx) {
    this.busy = true;
    this.state = "resolving";
    cx.notify();
    try {
      await this.player(["volume", this.dir, String(this.volume)]);
      const r = await this.player(["start", this.dir]);
      if (r.stdout.trim() === "missing") {
        this.state = "missing";
        notify({
          title: "Claude FM",
          body: "Servono yt-dlp e ffmpeg (ffplay): brew install yt-dlp ffmpeg",
          level: "warning",
        });
      }
    } catch (e) {
      this.state = "error";
    }
    this.busy = false;
    cx.notify();
  }

  async stop(cx) {
    this.busy = true;
    this.state = "off";
    cx.notify();
    try { await this.player(["stop", this.dir]); } catch { /* niente */ }
    this.busy = false;
    cx.notify();
  }

  async toggle(cx) {
    if (this.busy) return;
    if (this.state === "playing" || this.state === "resolving") await this.stop(cx);
    else await this.start(cx);
  }

  // Il volume si applica dopo una breve pausa: ffplay riparte (stesso URL) a ogni cambio.
  nudge(delta, cx) {
    const v = Math.max(0, Math.min(100, this.volume + delta));
    if (v === this.volume) return;
    this.volume = v;
    writeStore("radio.volume", String(v));
    this.volumeTask?.cancel();
    this.volumeTask = cx.timer.after(450, (cx) => {
      this.volumeTask = null;
      cx.spawn(async (cx) => {
        try { await this.player(["volume", this.dir, String(this.volume)]); } catch { /* niente */ }
        cx.notify();
      });
    });
    cx.notify();
  }

  onWheel(e, cx) {
    this.wheel += e.delta?.y ?? 0;
    while (Math.abs(this.wheel) >= WHEEL_PX) {
      const dir = Math.sign(this.wheel);
      this.wheel -= dir * WHEEL_PX;
      this.nudge(dir * STEP, cx);
    }
    if (e.touch_phase === "ended" || e.touch_phase === "cancelled") this.wheel = 0;
  }

  render(cx) {
    const t = theme();
    const on = this.state === "playing" || this.state === "resolving";
    const label =
      this.state === "resolving" ? "Claude FM · connessione…"
      : this.state === "error" ? "Claude FM · stream non raggiungibile"
      : this.state === "missing" ? "Claude FM · manca yt-dlp/ffmpeg"
      : "Claude FM";
    const labelColor =
      this.state === "playing" ? t.foreground
      : this.state === "error" || this.state === "missing" ? t.blocked
      : t.muted;

    // Il blocco riceve una fetta della status bar: il controllo sta sul bordo destro, accanto a worklog-bar.
    return h_flex().size_full().justify_end().child(this.control(t, on, label, labelColor));
  }

  // Due zone distinte: a sinistra avvia/ferma, a destra il volume (− 60% +). La rotella vale su tutto il controllo.
  control(t, on, label, labelColor) {
    return h_flex()
      .id("radio-bar")
      .h_full()
      .items_center()
      .text_size(11.8)
      .on_scroll_wheel((e, cx) => this.onWheel(e, cx))
      .child(this.toggleArea(t, on, label, labelColor))
      .when(on, (el) => el.child(this.volumeArea(t)));
  }

  volumeArea(t) {
    const muted = this.volume === 0;
    return h_flex()
      .h_full()
      .pr(6)
      .gap(1)
      .items_center()
      .child(this.volumeButton(t, "radio-quieter", "−", -STEP, this.volume > 0))
      .child(
        div()
          .w(32)
          .flex()
          .justify_center()
          .text_color(muted ? t.dim : t.muted)
          .child(muted ? "muto" : `${this.volume}%`),
      )
      .child(this.volumeButton(t, "radio-louder", "+", STEP, this.volume < 100));
  }

  volumeButton(t, id, sym, delta, enabled) {
    return div()
      .id(id)
      .w(18)
      .h(18)
      .rounded(4)
      .flex()
      .items_center()
      .justify_center()
      .text_size(13)
      .text_color(enabled ? t.muted : t.dim)
      .when(enabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => this.nudge(delta, cx)),
      )
      .child(sym);
  }

  toggleArea(t, on, label, labelColor) {
    return h_flex()
      .id("radio-toggle")
      .h_full()
      .px(8)
      .gap(6)
      .items_center()
      .cursor_pointer()
      .hover((s) => s.bg(t.raised))
      .on_click((_e, cx) => { cx.spawn(async (cx) => this.toggle(cx)); })
      .child(
        svg(on ? "mods/radio/stop.svg" : "mods/radio/play.svg")
          .size(10)
          .text_color(on ? t.accent : t.muted),
      )
      .when(this.state === "playing", (el) =>
        el.child(div().text_color(t.accent).frames(EQ, 180)),
      )
      .when(this.state === "resolving", (el) =>
        el.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.dim).spin(900)),
      )
      .when(this.state === "off", (el) =>
        el.child(svg("mods/radio/radio.svg").size(12).text_color(t.dim)),
      )
      .child(div().text_color(labelColor).child(label));
  }

  async close(_cx) {
    if (this.state === "playing" || this.state === "resolving") {
      writeStore("radio.resumeAt", String(Date.now()));
      await exec("/bin/sh", [this.script, "stop", this.dir]);
    }
  }
}
