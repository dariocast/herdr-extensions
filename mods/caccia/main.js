// Caccia al Tesoro mod entry point for Herdr.
// Three views chosen via layout props:
//   { "mod": "caccia", "props": { "view": "button" } }  icon in tabs-row
//   { "mod": "caccia", "props": { "view": "panel" } }   main workbench inside panel-body stack
//   { "mod": "caccia", "props": { "view": "bar" } }     compact status bar pill
import { View } from "gpui-kit";
import { props as herdrProps, checking, nextCommand } from "herdr";

import * as api from "./api.js";
import { Button } from "./button.js";
import { Panel } from "./panel.js";
import { Bar } from "./bar.js";

const VIEWS = { button: Button, panel: Panel, bar: Bar };

export default class Caccia extends View {
  init(_props, cx) {
    this.props = { ...(herdrProps() ?? {}) };
    const viewName = this.props.view ?? "panel";
    const Impl = VIEWS[viewName] ?? Panel;
    this.impl = new Impl();
    this.impl.init(this.props, cx);

    // Handle command palette invocations on the persistent button (or bar when button isn't used)
    if (viewName !== "button" || checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "caccia.open") api.togglePanel(this.props);
        else if (c === "caccia.new") {
          api.openPanel(this.props);
          api.dispatchAction("new");
        } else if (c === "caccia.paste") {
          api.openPanel(this.props);
          api.dispatchAction("paste");
        } else if (c === "caccia.pollogpt") {
          api.openPanel(this.props);
          api.dispatchAction("pollogpt");
        } else if (c === "caccia.agent") {
          api.openPanel(this.props);
          api.dispatchAction("launch");
        } else if (c === "caccia.geo") {
          api.openPanel(this.props);
          api.dispatchAction("geo");
        } else if (c === "caccia.lab") {
          api.openPanel(this.props);
          api.dispatchAction("lab");
        }
        cx.notify();
      }
    });
  }

  render(cx) {
    return this.impl.render(cx);
  }

  async close(cx) {
    await this.impl.close?.(cx);
  }
}
