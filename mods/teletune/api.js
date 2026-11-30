// Il daemon della CLI di TeleTune (`teletune daemon`, HTTP su 127.0.0.1:47770) gira come terminale di herdr-core,
// avviato al primo bisogno con `hc run --bg`. Il mod parla con lui solo via `fetch`.
import { hc, exec, home, layout, run } from "herdr";

export const PORT = 47770;
const BASE = `http://127.0.0.1:${PORT}`;
const NAME = "teletune-daemon";

// Cartella della CLI (contiene bin/teletune). Da lì il daemon trova anche le credenziali Telegram (../local.properties).
export const cliDir = (props) => props?.cli ?? `${home()}/Workspaces/Others/teletune/cli`;
export const binPath = (props) => `${cliDir(props)}/bin/teletune`;

export const INSTALL_HINT =
  "Compila la CLI (cd teletune/cli && go build -o ./bin/teletune ./cmd/teletune) o metti `teletune` nel PATH.";

// Dove sta la CLI: prima <cli>/bin/teletune (lavora nella cartella della CLI), poi `teletune` nel PATH (lavora nella
// home, le credenziali vengono da ~/.teletune/.env o dall'ambiente). null se non è installata.
export async function resolveCli(props) {
  try {
    const r = await exec("/bin/sh", ["-c",
      '[ -x "$1/bin/teletune" ] && { echo "$1/bin/teletune"; exit 0; }; command -v teletune', "teletune", cliDir(props)],
      { timeout: 10000 });
    const bin = r.code === 0 ? r.stdout.trim().split("\n")[0] : "";
    if (!bin) return null;
    return { bin, cwd: bin === binPath(props) ? cliDir(props) : home() };
  } catch {
    return null;
  }
}

export async function api(path, body) {
  const options = body === undefined
    ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(BASE + path, options);
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  if (!r.ok) throw new Error(data?.error ?? `TeleTune: HTTP ${r.status}`);
  return data;
}

export async function health() {
  try {
    const h = await api("/api/health");
    return h?.ok ? h : null;
  } catch {
    return null;
  }
}

export class SetupError extends Error {}

// Avvia il daemon se nessuno risponde sulla porta. Lo stesso terminale serve tutte le copie del mod.
export async function ensureDaemon(props, cx) {
  if (await health()) return;
  const cli = await resolveCli(props);
  if (!cli) throw new SetupError(`TeleTune CLI non installata. ${INSTALL_HINT}`);
  const r = await hc([
    "run", "--bg", "--json", "--no-parent", "--rm",
    "--name", NAME,
    "--cwd", cli.cwd,
    "--label", "app=teletune",
    "--", cli.bin, "daemon", "--port", String(PORT),
  ]);
  if (r.code !== 0) {
    const msg = (r.stderr || r.stdout).trim();
    if (/unique|exists|taken/i.test(msg)) {
      // un terminale con quel nome c'è già: sta partendo, lo si aspetta
    } else {
      throw new SetupError(`Il daemon di TeleTune non parte: ${msg || "errore sconosciuto"}`);
    }
  }
  for (let i = 0; i < 40; i++) {
    await cx.sleep(250);
    if (await health()) return;
  }
  throw new SetupError(`Il daemon di TeleTune non risponde (controlla ${cli.bin} e \`hc ls\`).`);
}

export async function stopDaemon() {
  await hc(["kill", NAME]).catch(() => null);
}

// --- pannello nel layout -------------------------------------------------------------------------

export const ids = (props) => ({
  panel: props?.panel ?? "panel",
  stack: props?.stack ?? "panel-body",
  child: props?.child ?? "teletune",
});

function find(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const f = find(c, id);
    if (f) return f;
  }
  return null;
}

export function panelShown(props) {
  const { panel, stack, child } = ids(props);
  const root = layout();
  const p = find(root, panel);
  const s = find(root, stack);
  return Boolean(p && !p.hidden && s?.active === child);
}

export function togglePanel(props) {
  const { panel, stack, child } = ids(props);
  if (panelShown(props)) run("layout.hide", { id: panel });
  else {
    run("layout.select", { stack, child });
    run("layout.show", { id: panel });
  }
}

// --- formattazione -------------------------------------------------------------------------------

export function fmtTime(ms) {
  const s = Math.max(0, Math.floor((ms ?? 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const artistOf = (t) => (t?.artist && t.artist.trim()) || "Artista sconosciuto";
