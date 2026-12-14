// Compact status bar widget for layouts/caccia.json: shows active clue + quick Paste & Launch AI triggers.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";

import * as api from "./api.js";

export class Bar {
  init(props) {
    this.props = props;
  }

  render() {
    const t = theme();
    const clue = api.getActiveClueShared();
    const shown = api.panelShown(this.props);
    const label = clue
      ? `#${String(clue.number ?? 0).padStart(2, "0")} ${clue.title}`
      : "Caccia · Nessun indizio";

    return h_flex()
      .id("caccia-bar")
      .size_full()
      .justify_end()
      .items_center()
      .gap(2)
      .px(6)
      .text_size(11.8)
      .child(
        h_flex()
          .id("caccia-bar-toggle")
          .h_full()
          .px(6)
          .gap(5)
          .items_center()
          .rounded(4)
          .cursor_pointer()
          .bg(shown ? t.raised : t.chrome)
          .hover((s) => s.bg(t.raised))
          .on_click(() => api.togglePanel(this.props))
          .child(
            svg("mods/caccia/compass.svg")
              .size(12)
              .text_color(clue ? t.accent : t.muted),
          )
          .child(
            div()
              .max_w(190)
              .truncate()
              .text_color(clue ? t.foreground : t.muted)
              .child(label),
          ),
      )
      .child(
        h_flex()
          .id("caccia-bar-paste")
          .h(20)
          .px(5)
          .gap(4)
          .items_center()
          .rounded(4)
          .cursor_pointer()
          .text_color(t.muted)
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click(() => {
            api.openPanel(this.props);
            api.dispatchAction("paste");
          })
          .child(svg("mods/caccia/paste.svg").size(11))
          .child("Incolla"),
      )
      .child(
        h_flex()
          .id("caccia-bar-launch")
          .h(20)
          .px(5)
          .gap(4)
          .items_center()
          .rounded(4)
          .cursor_pointer()
          .text_color(t.accent)
          .hover((s) => s.bg(t.raised))
          .on_click(() => {
            api.openPanel(this.props);
            api.dispatchAction("launch");
          })
          .child("▶ IA"),
      );
  }
}
