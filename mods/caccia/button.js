// Icon button in tabs-row next to Files/Changes/TeleTune: toggles the Caccia workbench panel.
import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";

import * as api from "./api.js";

export class Button {
  init(props) {
    this.props = props;
  }

  render() {
    const t = theme();
    const on = api.panelShown(this.props);
    const activeClue = api.getActiveClueShared();
    const hasClue = Boolean(activeClue && activeClue.status !== "solved");
    const stop = (_e, cx) => cx.stop_propagation();

    return h_flex()
      .size_full()
      .pr(8)
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .id("caccia-button")
          .h(26)
          .w(30)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(6)
          .bg(on ? t.selected : t.chrome)
          .text_color(on ? t.foreground : hasClue ? t.accent : t.muted)
          .hover((s) => s.bg(t.hover))
          .cursor_pointer()
          .on_mouse_down("left", stop)
          .on_click(() => api.togglePanel(this.props))
          .child(svg("mods/caccia/compass.svg").size(15)),
      );
  }
}
