// Tiene il layout in piedi quando manca qualcosa. I blocchi facoltativi partono nascosti nel file del layout
// ("hidden": true: un blocco nascosto non carica il suo mod, quindi niente errori se il mod non c'è); questo mod
// controlla le dipendenze di ciascuno e mostra solo quelli che possono funzionare. Ricontrolla ogni minuto, così un
// programma installato dopo fa comparire il suo blocco, e uno tolto lo fa sparire.
//   { "mod": "layout-guard", "props": { "rules": [
//       { "blocks": ["worklog-bar-block"], "mods": ["worklog-bar", "worklog-dialog"], "any": ["worklog"] } ] } }
// Una regola è soddisfatta se tutte le cartelle in "mods" esistono in ~/.config/herdr-app/mods e almeno una voce di
// "any" c'è: un percorso eseguibile ("/..." o "~/...") oppure un comando nel PATH. Senza "any" bastano i mod.
import { View, div } from "gpui-kit";
import { props as herdrProps, exec, appHome, home, layout, run, checking } from "herdr";

const CHECK = `
mods="$1"; shift
for m in $mods; do [ -f "$m/main.js" ] || exit 1; done
[ $# -eq 0 ] && exit 0
for x in "$@"; do
  case "$x" in
    /*) [ -x "$x" ] && exit 0 ;;
    *) command -v "$x" >/dev/null 2>&1 && exit 0 ;;
  esac
done
exit 1`;

function find(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const f = find(c, id);
    if (f) return f;
  }
  return null;
}

const expand = (p) => (p.startsWith("~/") ? home() + p.slice(1) : p);

export default class LayoutGuard extends View {
  init(_props, cx) {
    this.rules = Array.isArray(herdrProps()?.rules) ? herdrProps().rules : [];
    if (checking()) return;
    cx.spawn(async (cx) => this.apply(cx));
    cx.timer.every(60000, (cx) => { cx.spawn(async (cx) => this.apply(cx)); });
  }

  async satisfied(rule) {
    const mods = (rule.mods ?? []).map((m) => `${appHome()}/mods/${m}`).join(" ");
    const any = (rule.any ?? []).map(expand);
    try {
      const r = await exec("/bin/sh", ["-c", CHECK, "guard", mods, ...any], { timeout: 10000 });
      return r.code === 0;
    } catch {
      return false;
    }
  }

  async apply(_cx) {
    for (const rule of this.rules) {
      const ok = await this.satisfied(rule);
      const root = layout();
      for (const id of rule.blocks ?? []) {
        const node = find(root, id);
        if (!node) continue;
        if (ok && node.hidden) run("layout.show", { id });
        else if (!ok && !node.hidden) run("layout.hide", { id });
      }
    }
  }

  render() {
    return div();
  }
}
