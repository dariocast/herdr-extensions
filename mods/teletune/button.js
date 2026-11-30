// L'icona musicale accanto a Files e Changes: apre e chiude il pannello TeleTune. Si colora d'accento mentre suona.
import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, checking } from "herdr";

import * as api from "./api.js";

export class Button {
  init(props, cx) {
    this.props = props;
    this.playing = false;
    if (checking()) return;
    // Solo per il colore dell'icona: se il daemon è spento la richiesta fallisce subito e non lo si avvia.
    cx.timer.every(4000, (cx) => {
      cx.spawn(async (cx) => {
        let playing = false;
        try { playing = Boolean((await api.api("/api/state"))?.player?.isPlaying); } catch { playing = false; }
        if (playing !== this.playing) {
          this.playing = playing;
          cx.notify();
        }
      });
    });
  }

  render() {
    const t = theme();
    const on = api.panelShown(this.props);
    const stop = (_e, cx) => cx.stop_propagation();
    return h_flex().size_full().pr(10).items_center().justify_end().bg(t.chrome).border_b(1).border_color(t.border)
      .child(
        h_flex().id("teletune-button").h(26).w(30).flex_none().items_center().justify_center().rounded(6)
          .bg(on ? t.selected : t.chrome)
          .text_color(this.playing ? t.accent : on ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover))
          .cursor_pointer()
          .on_mouse_down("left", stop)
          .on_click(() => api.togglePanel(this.props))
          .child(svg("mods/teletune/music.svg").size(15)),
      );
  }
}
