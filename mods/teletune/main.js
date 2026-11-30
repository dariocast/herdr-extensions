// TeleTune in herdr: l'icona musicale accanto a Files e Changes e il pannello per cercare e ascoltare brani e
// playlist, sopra il daemon della CLI di TeleTune (../teletune/cli). Due viste scelte dalle props del layout:
//   { "mod": "teletune", "props": { "view": "button" } }   l'icona (blocco accanto alla barra delle tab)
//   { "mod": "teletune", "props": { "view": "panel" } }    il pannello (figlio "teletune" dello stack del pannello)
// Props facoltative di entrambe: "cli" (cartella della CLI), "panel" / "stack" / "child" (id nel layout).
import { View } from "gpui-kit";
import { props as herdrProps, checking, nextCommand } from "herdr";

import * as api from "./api.js";
import { Button } from "./button.js";
import { Panel } from "./panel.js";

const VIEWS = { button: Button, panel: Panel };

export default class TeleTune extends View {
  init(_props, cx) {
    this.props = { ...(herdrProps() ?? {}) };
    const Impl = VIEWS[this.props.view] ?? Panel;
    this.impl = new Impl();
    this.impl.init(this.props, cx);
    // I comandi della palette li gestisce solo l'icona, che è sempre a schermo: una copia sola, nessun doppio clic.
    if (this.props.view !== "button" || checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "teletune.open") api.togglePanel(this.props);
        else if (c === "teletune.toggle" || c === "teletune.next" || c === "teletune.prev") {
          const path = c.split(".")[1];
          try {
            await api.ensureDaemon(this.props, cx);
            await api.api(`/api/player/${path}`, {});
          } catch { /* il pannello mostra l'errore quando si apre */ }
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
