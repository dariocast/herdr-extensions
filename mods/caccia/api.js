// Bridge between Herdr UI, caccia-cli.py, and AI agent spaces/tabs.
import {
  exec,
  home,
  appHome,
  layout,
  run,
  spaces,
  panes,
  focused,
  agents,
  shared,
  setShared,
  notify,
  window,
  readTextFile,
  writeTextFile,
} from "herdr";

export const CLI_PATH = () => `${appHome()}/mods/caccia/caccia-cli.py`;
export const PREVIEW_DIR = () => `${appHome()}/data/caccia/preview`;
export const POLLO_STAGING_DIR = () => `${appHome()}/data/caccia/pollogpt`;
export const HARNESS_PATH_FILE = () => `${appHome()}/data/caccia/harness.path`;
export const previewRel = (filename) => (filename ? `data/caccia/preview/${filename}` : null);

export function expandHome(p) {
  if (!p) return p;
  if (p === "~") return home();
  if (p.startsWith("~/")) return `${home()}/${p.slice(2)}`;
  return p;
}

const CANDIDATE_HARNESS_SUBPATHS = [
  "Documents/1 Projects/caccia-harness",
  "Documents/caccia-harness",
  "Projects/caccia-harness",
  "Workspaces/caccia-harness",
  "Workspaces/Others/caccia-harness",
  "Developer/caccia-harness",
  "code/caccia-harness",
];

// Sync resolver — used at first render for a sensible initial guess.
// Priority: props.harness → active space folder named caccia-harness →
//           any space folder named caccia-harness → hardcoded fallback.
export function harnessDir(props) {
  if (props?.harness) return expandHome(String(props.harness));
  const allSpaces = spaces();
  const active = allSpaces.find((s) => s.active);
  if (active?.folder && /(?:^|\/)caccia-harness\/?$/.test(active.folder)) {
    return active.folder.replace(/\/+$/, "");
  }
  const existing = allSpaces.find((s) => s.folder && /(?:^|\/)caccia-harness\/?$/.test(s.folder));
  if (existing) return existing.folder.replace(/\/+$/, "");
  return `${home()}/Documents/1 Projects/caccia-harness`;
}

async function looksLikeHarness(path) {
  if (!path) return false;
  try {
    const marker = await readTextFile(`${path}/AGENTS.md`);
    return typeof marker === "string" && /Caccia al Tesoro/i.test(marker);
  } catch {
    return false;
  }
}

// Async resolver — tries harder than `harnessDir`: validates candidates by
// probing `AGENTS.md`, and persists the first good hit to `harness.path` so
// subsequent sessions are instant.
export async function resolveHarnessDir(props) {
  if (props?.harness) {
    const p = expandHome(String(props.harness)).replace(/\/+$/, "");
    if (await looksLikeHarness(p)) return p;
  }

  // Spaces: match exact folder name, then any space whose folder *contains*
  // a `caccia-harness` subdir (e.g. parent workspace).
  const allSpaces = spaces();
  const spaceCandidates = [];
  for (const s of allSpaces.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0))) {
    if (!s.folder) continue;
    const folder = s.folder.replace(/\/+$/, "");
    if (/(?:^|\/)caccia-harness$/.test(folder)) spaceCandidates.push(folder);
    spaceCandidates.push(`${folder}/caccia-harness`);
  }
  for (const c of spaceCandidates) {
    if (await looksLikeHarness(c)) {
      await persistHarnessPath(c);
      return c;
    }
  }

  // Persisted hint from a previous successful resolution.
  try {
    const saved = (await readTextFile(HARNESS_PATH_FILE())).trim();
    if (saved && (await looksLikeHarness(saved))) return saved;
  } catch {
    /* no persisted hint */
  }

  // Scan common parent dirs under $HOME.
  for (const sub of CANDIDATE_HARNESS_SUBPATHS) {
    const candidate = `${home()}/${sub}`;
    if (await looksLikeHarness(candidate)) {
      await persistHarnessPath(candidate);
      return candidate;
    }
  }

  // Last resort: return the sync fallback so the caller can still surface
  // a clear error via `cli init`.
  return harnessDir(props);
}

async function persistHarnessPath(path) {
  try {
    await writeTextFile(HARNESS_PATH_FILE(), path);
  } catch {
    /* non-critical */
  }
}

export async function cli(args, timeoutMs = 60000) {
  const r = await exec("python3", [CLI_PATH(), ...args], { timeout: timeoutMs });
  const raw = (r.stdout || "").trim();
  let parsed = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (r.code !== 0 || (parsed && parsed.ok === false)) {
    const msg = parsed?.error || (r.stderr || raw || `caccia-cli exited with ${r.code}`).trim();
    throw new Error(msg);
  }
  if (!parsed) {
    throw new Error((r.stderr || "Risposta vuota da caccia-cli.py").trim());
  }
  return parsed;
}

// --- Layout panel helpers -----------------------------------------------------------------------

export const ids = (props) => ({
  panel: props?.panel ?? "panel",
  stack: props?.stack ?? "panel-body",
  child: props?.child ?? "caccia",
});

function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const f = findNode(c, id);
    if (f) return f;
  }
  return null;
}

export function panelShown(props) {
  const { panel, stack, child } = ids(props);
  const root = layout();
  const p = findNode(root, panel);
  const s = findNode(root, stack);
  return Boolean(p && !p.hidden && s?.active === child);
}

export function openPanel(props) {
  const { panel, stack, child } = ids(props);
  run("layout.select", { stack, child });
  run("layout.show", { id: panel });
}

export function togglePanel(props) {
  const { panel } = ids(props);
  if (panelShown(props)) run("layout.hide", { id: panel });
  else openPanel(props);
}

// --- Shared state sync (panel <-> button <-> bar) ----------------------------------------------

export function getActiveClueShared() {
  const v = shared("caccia.activeClue");
  return v && typeof v === "object" ? v : null;
}

export function setActiveClueShared(clue) {
  if (!clue) {
    setShared("caccia.activeClue", null);
    return;
  }
  setShared("caccia.activeClue", {
    id: clue.id,
    number: clue.number,
    title: clue.title,
    status: clue.status || "active",
  });
}

export function dispatchAction(type, payload = null) {
  setShared("caccia.action", { type, payload, ts: Date.now() });
}

export function readAction() {
  const v = shared("caccia.action");
  return v && typeof v === "object" ? v : null;
}

// --- Agent & Space Orchestration ---------------------------------------------------------------

export function clueTagPrefix(clue) {
  const n = String(clue?.number ?? 0).padStart(2, "0");
  return `#${n}`;
}

export function findHarnessSpace(harnessPath) {
  const norm = harnessPath.replace(/\/+$/, "");
  return spaces().find((s) => !s.machine && (s.folder || "").replace(/\/+$/, "") === norm) ?? null;
}

export function ensureHarnessSpace(harnessPath) {
  const existing = findHarnessSpace(harnessPath);
  if (existing) {
    if (!existing.active) run("space.select", { id: existing.id });
    return existing.id;
  }
  run("space.new", { name: "Caccia", folder: harnessPath });
  return undefined;
}

export function clueAgents(clue, harnessPath) {
  if (!clue) return [];
  const all = agents();
  const norm = (harnessPath || "").replace(/\/+$/, "");
  const hSpace = spaces().find((s) => !s.machine && (s.folder || "").replace(/\/+$/, "") === norm);
  const spaceId = hSpace?.id;
  if (!spaceId) return [];
  const tag = clueTagPrefix(clue);
  const titleLow = (clue.title || "").toLowerCase();

  return all.filter((a) => {
    if (a.space !== spaceId) return false;
    const tname = (a.tab_name || "").toLowerCase();
    return (tag && tname.startsWith(tag.toLowerCase())) || (titleLow && tname.includes(titleLow));
  });
}

export function buildInitialPrompt(clue) {
  const num = String(clue?.number ?? 0).padStart(2, "0");
  const title = clue?.title || clue?.id || "";
  return [
    `Lavoriamo sull'indizio #${num}: "${title}".`,
    `Segui rigorosamente il protocollo in AGENTS.md.`,
    `1. Leggi indizi/${clue.id}/indizio.md, indizi/${clue.id}/triage.md e indizi/${clue.id}/notes.md.`,
    `2. Ispeziona eventuali allegati dentro indizi/${clue.id}/files/ (e files/triage/).`,
    `3. Esegui verifiche deterministiche con Python e interroga materials/geo/query_geo.py invece di indovinare.`,
    `4. Aggiorna indizi/${clue.id}/notes.md con [VALIDATO DAL COMITATO], [IPOTESI] e [SCARTATO], poi guidami passo passo.`,
  ].join("\n");
}

export function buildUpdatePrompt(kind, content, clue) {
  const num = String(clue?.number ?? 0).padStart(2, "0");
  if (kind === "Hint umano") {
    return [
      `[HINT UMANO — INDIZIO #${num}]`,
      content ? `Spunto dell'operatore: ${content}` : "",
      `Verifica oggettivamente questo spunto umano e integralo in indizi/${clue.id}/notes.md (seguendo AGENTS.md).`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (kind.startsWith("Aiuto")) {
    return [
      `[${kind.toUpperCase()} DEL COMITATO — INDIZIO #${num}]`,
      content ? `Testo aiuto: ${content}` : "",
      `Ho registrato l'aiuto ufficiale in indizi/${clue.id}/indizio.md. Usa subito questo vincolo per restringere o ricalibrare le ipotesi in notes.md.`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (kind === "Import PolloGPT") {
    return [
      `[IMPORT DA POLLOGPT — INDIZIO #${num}]`,
      content,
      `Rileggi indizi/${clue.id}/indizio.md, triage.md e files/pollogpt/. Traccia, aiuti e V.D.R. evidenziato sono certi; le note di squadra sono ipotesi da verificare. Poi aggiorna notes.md.`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (kind === "Indizio risolto") {
    return [
      `[INDIZIO #${num} RISOLTO]`,
      `Il Comitato ha dato il verde: smetti di cercare altre piste e registra la soluzione.`,
      `Trova luogo e catena logica in quest'ordine, fermandoti alla prima fonte che basta:`,
      `1. questa conversazione, se l'operatore ha confermato una soluzione;`,
      `2. Intersfacc, con lo strumento \`indizio\` di PolloGPT, solo se restituisce proprio «${clue.title}»: il ragionamento accettato nel periodo di silenzio o il V.D.R. segnato VERDE. Un testo senza esito esplicito non è la soluzione. Ignora la lavagna;`,
      `3. altrimenti chiedila a me, senza dedurla.`,
      `Poi scrivi luogo, catena e fonte in indizi/${clue.id}/notes.md sotto [VALIDATO DAL COMITATO], aggiorna la tabella degli indizi risolti in AGENTS.md e salva il luogo con:`,
      `python3 "${CLI_PATH()}" update --harness . --id ${clue.id} --json '{"solution": "<luogo, comune>"}'`,
      `Nel JSON scrivi gli apostrofi come \\u0027.`,
    ].join("\n");
  }
  if (kind === "V.D.R. Validato") {
    return [
      `[V.D.R. VALIDATO — GROUND TRUTH — INDIZIO #${num}]`,
      content ? `Parti validate e certe:\n${content}` : "",
      `Ho aggiornato il V.D.R. certo in indizi/${clue.id}/indizio.md. Consideralo Ground Truth immutabile: scarta ogni ipotesi in conflitto e prosegui da questi punti fermi.`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  return [
    `[AGGIORNAMENTO INDIZIO #${num} — ${kind}]`,
    content ? `Dettaglio: ${content}` : "",
    `Ho aggiornato indizi/${clue.id}/indizio.md e/o notes.md. Rileggili e aggiorna subito le ipotesi (scartando ciò che è smentito e consolidando il Ground Truth).`,
  ]
    .filter(Boolean)
    .join("\n");
}

function usesInteractiveFlag(agent) {
  const bin = (agent?.run?.[0] || "").split(/[\\/]/).pop().toLowerCase();
  const key = (agent?.key || "").toLowerCase();
  return bin === "agy" || bin === "antigravity" || bin === "gemini" || key === "antigravity" || key === "agy" || key === "gemini";
}

async function waitForNewPane(seenPanes, cx, maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    await cx.sleep(100);
    const created = panes().find((p) => !seenPanes.has(p.pane));
    if (created) {
      seenPanes.add(created.pane);
      return created.pane;
    }
  }
  return focused()?.pane ?? null;
}

export async function launchAgentTab(agent, clue, harnessPath, _cx) {
  const existing = findHarnessSpace(harnessPath);
  const tabName = `${clueTagPrefix(clue)} ${clue.title}`.slice(0, 32);
  const prompt = buildInitialPrompt(clue);
  const launchFields = usesInteractiveFlag(agent)
    ? { argv: [...agent.run, "-i", prompt] }
    : { argv: agent.run, task: prompt };

  if (existing) {
    if (!existing.active) run("space.select", { id: existing.id });
    run("tab.new", {
      name: tabName,
      space: existing.id,
      folder: harnessPath,
      ...launchFields,
    });
  } else {
    run("space.new", {
      name: "Caccia",
      folder: harnessPath,
      tab: tabName,
      ...launchFields,
    });
  }
}

export async function launchSplitAgents(agentsList, clue, harnessPath, cx) {
  if (!Array.isArray(agentsList) || agentsList.length < 2) return;
  const seenPanes = new Set(panes().map((p) => p.pane));
  await launchAgentTab(agentsList[0], clue, harnessPath, cx);
  let targetPane = await waitForNewPane(seenPanes, cx, 40);

  const prompt = buildInitialPrompt(clue);
  const pastedNames = [];

  for (const ag of agentsList.slice(1)) {
    const argv = usesInteractiveFlag(ag) ? [...ag.run, "-i", prompt] : ag.run;
    run(
      "pane.split",
      targetPane ? { direction: "right", pane: targetPane, argv } : { direction: "right", argv },
    );
    const nextPane = await waitForNewPane(seenPanes, cx, 30);
    if (nextPane) targetPane = nextPane;

    if (!usesInteractiveFlag(ag)) {
      await cx.sleep(800);
      if (targetPane) run("pane.focus", { pane: targetPane });
      cx.write_to_clipboard(prompt);
      run("terminal.paste");
      pastedNames.push(ag.name);
    }
  }

  if (pastedNames.length > 0) {
    notify({
      title: `Split ${agentsList.length} Agenti avviato`,
      body: `Prompt iniziale incollato per ${pastedNames.join(", ")}: premi Invio se necessario.`,
      level: "info",
      timeout: 5000,
    });
  }
}

export async function sendToAgent(agentAddress, text, cx) {
  cx.write_to_clipboard(text);
  run("agent.focus", { terminal: agentAddress });
  await cx.sleep(140);
  run("terminal.paste");
  return true;
}

// --- Native macOS file helpers ------------------------------------------------------------------

export async function quickLook(absPath) {
  if (!absPath) return;
  const plat = window()?.platform;
  if (plat === "macos") {
    await exec("sh", ["-c", 'qlmanage -p "$1" >/dev/null 2>&1 &', "ql", absPath]).catch(() => null);
  } else {
    await openExternal(absPath);
  }
}

export async function openExternal(absPath) {
  if (!absPath) return;
  const plat = window()?.platform;
  if (plat === "linux") await exec("xdg-open", [absPath]).catch(() => null);
  else if (plat === "windows") await exec("powershell", ["-NoProfile", "-Command", `Start-Process '${absPath.replace(/'/g, "''")}'`]).catch(() => null);
  else await exec("open", [absPath]).catch(() => null);
}

export async function revealInFinder(absPath) {
  if (!absPath) return;
  const plat = window()?.platform;
  if (plat === "macos") await exec("open", ["-R", absPath]).catch(() => null);
  else await openExternal(absPath);
}

export function fmtTimeShort(iso) {
  if (!iso) return "";
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : iso.slice(0, 10);
}
