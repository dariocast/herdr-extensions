// Tab 1: Indizio — Title, Raw Text, Clipboard/File attachments, Hints & VDR feedback, Auto Triage.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";

import * as api from "./api.js";

const ENTRY_KINDS = [
  { id: "hint", label: "Hint (umano)" },
  { id: "aiuto", label: "Aiuto (Comitato)" },
];

function chipBtn(t, id, label, icon, onClick, { accent = false, solid = false } = {}) {
  return h_flex()
    .id(id)
    .h(24)
    .px(8)
    .gap(5)
    .items_center()
    .rounded(6)
    .cursor_pointer()
    .text_size(11.5)
    .when(solid, (el) => el.bg(t.solid).text_color(t.solid_foreground))
    .when(!solid, (el) =>
      el
        .bg(t.raised)
        .text_color(accent ? t.accent : t.foreground)
        .hover((s) => s.bg(t.hover)),
    )
    .on_click(onClick)
    .when(Boolean(icon), (el) => el.child(svg(icon).size(12)))
    .child(label);
}

function sectionHeader(t, title, rightEl = null) {
  return h_flex()
    .items_center()
    .justify_between()
    .gap(8)
    .child(div().text_size(11).font_semibold().text_color(t.muted).child(title))
    .when(Boolean(rightEl), (el) => el.child(rightEl));
}

function polloButton(panel, t) {
  return chipBtn(
    t,
    "caccia-pollo-import",
    panel.busy === "pollo" ? "Importo da PolloGPT…" : "Importa da PolloGPT",
    "mods/caccia/refresh.svg",
    (_e, cx) => {
      cx.spawn(async (cx) => panel.importPollo(cx));
    },
    { accent: true },
  );
}

// Import status: confirmation request, or the outcome of the last import.
function polloCard(panel, t) {
  const pending = panel.importPending;
  const done = panel.importDone?.clueId === panel.clue?.id ? panel.importDone : null;
  if (!pending && !done) return null;

  const card = v_flex().p(9).gap(7).rounded(6).bg(t.surface).border_1().border_color(t.accent).text_size(11.5);
  if (pending) {
    const m = pending.match;
    const local = m.id ? `#${String(m.number ?? 0).padStart(2, "0")} ${m.title}` : "";
    return card
      .child(
        div().child(
          m.id
            ? `PolloGPT ha «${pending.title}». Lo unisco a «${local}» o creo un nuovo indizio?`
            : `PolloGPT ha «${pending.title}», che qui non esiste. Creo un nuovo indizio?`,
        ),
      )
      .child(
        h_flex()
          .gap(6)
          .when(Boolean(m.id), (el) =>
            el.child(
              chipBtn(t, "caccia-pollo-merge", "Unisci", null, (_e, cx) => {
                cx.spawn(async (cx) => panel.confirmPollo(m.id, cx));
              }, { solid: true }),
            ),
          )
          .child(
            chipBtn(t, "caccia-pollo-new", "Crea nuovo", null, (_e, cx) => {
              cx.spawn(async (cx) => panel.confirmPollo(null, cx));
            }, { solid: !m.id }),
          )
          .child(
            chipBtn(t, "caccia-pollo-cancel", "Annulla", null, (_e, cx) => {
              panel.importPending = null;
              cx.notify();
            }),
          ),
      );
  }
  return card
    .child(div().child(`${done.summary} (${done.calls} chiamate PolloGPT)`))
    .children(done.warnings.map((w) => div().text_color(t.blocked).child(w)))
    .when(Boolean(done.solved) && panel.clue.status !== "solved", (el) =>
      el.child(div().child("Su Intersfacc questo indizio risulta risolto.")),
    )
    .child(
      h_flex()
        .gap(6)
        .when(Boolean(done.solved) && panel.clue.status !== "solved", (el) =>
          el.child(
            chipBtn(t, "caccia-pollo-solved", "Segna risolto", null, (_e, cx) => {
              cx.spawn(async (cx) => panel.toggleSolved(cx));
            }, { solid: true }),
          ),
        )
        .when(done.changed && panel.activeAgents().length > 0, (el) =>
          el.child(
            chipBtn(t, "caccia-pollo-push", "⚡ Invia all'IA", "mods/caccia/send.svg", (_e, cx) => {
              cx.spawn(async (cx) => panel.pushImportToAgents(cx));
            }, { accent: true }),
          ),
        )
        .child(
          chipBtn(t, "caccia-pollo-close", "Chiudi", null, (_e, cx) => {
            panel.importDone = null;
            cx.notify();
          }),
        ),
    );
}

export function renderClueTab(panel, t) {
  const clue = panel.clue;
  const importCard = polloCard(panel, t);

  if (panel.creating || !clue) {
    return v_flex()
      .p(12)
      .gap(10)
      .child(h_flex().child(polloButton(panel, t)))
      .when(Boolean(importCard), (el) => el.child(importCard))
      .child(
        v_flex()
          .p(12)
          .gap(10)
          .rounded(8)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .child(
            div()
              .text_size(13)
              .font_semibold()
              .child(clue ? "Nuovo indizio" : "Inizia un indizio"),
          )
          .child(
            div()
              .text_size(12)
              .text_color(t.muted)
              .child(
                "Crea una cartella dedicata in caccia-harness/indizi/ con indizio.md, triage.md e notes.md condivisi con gli agenti.",
              ),
          )
          .child(
            h_flex()
              .h(30)
              .px(9)
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.background)
              .child(Input.new(panel.newTitleInput).w_full().text_size(12.5).text_color(t.foreground)),
          )
          .child(
            h_flex()
              .gap(8)
              .justify_end()
              .when(Boolean(clue), (el) =>
                el.child(
                  chipBtn(t, "caccia-new-cancel", "Annulla", null, (_e, cx) => {
                    panel.creating = false;
                    cx.notify();
                  }),
                ),
              )
              .child(
                chipBtn(
                  t,
                  "caccia-new-confirm",
                  panel.busy === "create" ? "Creo…" : "Crea Indizio",
                  "mods/caccia/plus.svg",
                  (_e, cx) => {
                    cx.spawn(async (cx) => panel.createClue(cx));
                  },
                  { solid: true },
                ),
              ),
          ),
      );
  }

  const files = clue.files_detail ?? [];
  const artifacts = clue.triage_artifacts ?? [];
  const spectrograms = artifacts.filter((a) => a.kind === "spectrogram" && a.preview_rel);
  const hints = clue.hints ?? [];
  const humanHints = clue.human_hints ?? [];
  const vdrRaw = clue.vdr || "";
  const hasVdr = Boolean(vdrRaw.trim());
  const vdrLines = vdrRaw.split("\n").filter((l) => l.trim().length > 0).length;
  const triagePreview = (clue.triage_md || "").trim();

  return v_flex()
    .p(10)
    .gap(12)
    .child(h_flex().child(polloButton(panel, t)))
    .when(Boolean(importCard), (el) => el.child(importCard))
    // Title & Status row
    .child(
      v_flex()
        .gap(6)
        .child(
          sectionHeader(
            t,
            `INDIZIO #${String(clue.number ?? 0).padStart(2, "0")}`,
            h_flex()
              .gap(6)
              .items_center()
              .child(
                h_flex()
                  .id("caccia-status-toggle")
                  .h(20)
                  .px(7)
                  .items_center()
                  .rounded(4)
                  .cursor_pointer()
                  .text_size(11)
                  .bg(clue.status === "solved" ? t.done : t.raised)
                  .text_color(clue.status === "solved" ? t.background : t.muted)
                  .hover((s) => s.opacity(0.9))
                  .on_click((_e, cx) => {
                    cx.spawn(async (cx) => panel.toggleSolved(cx));
                  })
                  .child(clue.status === "solved" ? "✓ Risolto" : "In corso"),
              )
              .child(
                div()
                  .id("caccia-clue-finder")
                  .size(20)
                  .rounded(4)
                  .flex()
                  .items_center()
                  .justify_center()
                  .cursor_pointer()
                  .text_color(t.muted)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click(() => api.revealInFinder(clue.dir))
                  .child(svg("mods/caccia/external.svg").size(12)),
              ),
          ),
        )
        .child(
          h_flex()
            .h(28)
            .px(8)
            .items_center()
            .rounded(6)
            .border_1()
            .border_color(t.input)
            .bg(t.surface)
            .child(Input.new(panel.titleInput).w_full().text_size(12.5).text_color(t.foreground)),
        ),
    )

    // Raw text box
    .child(
      v_flex()
        .gap(5)
        .child(
          sectionHeader(
            t,
            "TESTO GREZZO",
            div()
              .text_size(10.5)
              .text_color(panel.clueDirty ? t.accent : t.dim)
              .child(panel.clueDirty ? "Salvataggio…" : "Sincronizzato in indizio.md"),
          ),
        )
        .child(
          div()
            .p(6)
            .rounded(6)
            .border_1()
            .border_color(t.input)
            .bg(t.surface)
            .child(Textarea.new(panel.bodyInput).w_full().text_size(12.5).text_color(t.foreground)),
        ),
    )

    // Attachments & Clipboard capture
    .child(
      v_flex()
        .gap(6)
        .child(
          sectionHeader(
            t,
            `ALLEGATI (${files.length})`,
            h_flex()
              .gap(5)
              .child(
                chipBtn(
                  t,
                  "caccia-paste-clip",
                  panel.busy === "paste" ? "Incollo…" : "Incolla",
                  "mods/caccia/paste.svg",
                  (_e, cx) => {
                    cx.spawn(async (cx) => panel.pasteClipboard(cx));
                  },
                  { accent: true },
                ),
              )
              .child(
                chipBtn(
                  t,
                  "caccia-pick-files",
                  "File…",
                  "mods/caccia/file.svg",
                  (_e, cx) => {
                    cx.spawn(async (cx) => panel.pickAndAddFiles(cx));
                  },
                ),
              ),
          ),
        )
        .when(files.length === 0, (el) =>
          el.child(
            div()
              .p(10)
              .rounded(6)
              .bg(t.surface)
              .text_size(11.5)
              .text_color(t.dim)
              .child("Nessun allegato. Usa «Incolla» per catturare immagini/screenshot dalla clipboard o «File…» per aggiungere PDF, audio, video o archivi."),
          ),
        )
        .when(files.length > 0, (el) =>
          el.child(
            v_flex()
              .gap(5)
              .children(
                files.map((f, idx) =>
                  v_flex()
                    .id(`caccia-file-card-${idx}`)
                    .p(7)
                    .gap(6)
                    .rounded(6)
                    .bg(t.surface)
                    .border_1()
                    .border_color(t.border)
                    .child(
                      h_flex()
                        .gap(8)
                        .items_center()
                        .when(Boolean(f.preview_rel), (row) =>
                          row.child(
                            div()
                              .size(40)
                              .flex_none()
                              .rounded(4)
                              .overflow_hidden()
                              .bg(t.background)
                              .cursor_pointer()
                              .on_click(() => api.quickLook(f.abs_path))
                              .child(image(f.preview_rel).size(40)),
                          ),
                        )
                        .when(!f.preview_rel, (row) =>
                          row.child(
                            h_flex()
                              .size(32)
                              .flex_none()
                              .rounded(5)
                              .bg(t.raised)
                              .items_center()
                              .justify_center()
                              .child(svg("mods/caccia/file.svg").size(14).text_color(t.muted)),
                          ),
                        )
                        .child(
                          v_flex()
                            .flex_1()
                            .min_w(0)
                            .gap(1)
                            .child(div().truncate().text_size(12).text_color(t.foreground).child(f.name))
                            .child(div().text_size(10.5).text_color(t.dim).child(f.size_human || "")),
                        )
                        .child(
                          h_flex()
                            .gap(4)
                            .flex_none()
                            .child(
                              chipBtn(t, `caccia-ql-${idx}`, "Zoom", null, () => api.quickLook(f.abs_path)),
                            )
                            .child(
                              div()
                                .id(`caccia-open-${idx}`)
                                .size(24)
                                .rounded(5)
                                .bg(t.raised)
                                .hover((s) => s.bg(t.hover))
                                .cursor_pointer()
                                .flex()
                                .items_center()
                                .justify_center()
                                .on_click(() => api.openExternal(f.abs_path))
                                .child(svg("mods/caccia/external.svg").size(11).text_color(t.muted)),
                            ),
                        ),
                    ),
                ),
              ),
          ),
        ),
    )

    // Hint (umani) & Aiuti ufficiali (1..N)
    .child(
      v_flex()
        .gap(6)
        .child(
          sectionHeader(
            t,
            "HINT & AIUTI",
            panel.activeAgents().length > 0
              ? chipBtn(
                  t,
                  "caccia-push-clue",
                  "⚡ Invia all'IA",
                  "mods/caccia/send.svg",
                  (_e, cx) => {
                    cx.spawn(async (cx) => panel.pushUpdateToAgents("Aggiornamento indizio", "", cx));
                  },
                  { accent: true },
                )
              : null,
          ),
        )
        .child(
          h_flex()
            .gap(4)
            .children(
              ENTRY_KINDS.map((k) => {
                const on = panel.fbKind === k.id;
                return h_flex()
                  .id(`caccia-fbk-${k.id}`)
                  .h(22)
                  .px(8)
                  .items_center()
                  .rounded(5)
                  .cursor_pointer()
                  .text_size(11)
                  .border_1()
                  .border_color(on ? t.accent : t.border)
                  .bg(on ? t.selected : t.raised)
                  .text_color(on ? t.foreground : t.muted)
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, cx) => {
                    panel.fbKind = k.id;
                    cx.notify();
                  })
                  .child(k.label);
              }),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .child(
              h_flex()
                .flex_1()
                .min_w(0)
                .h(28)
                .px(8)
                .items_center()
                .rounded(6)
                .border_1()
                .border_color(t.input)
                .bg(t.surface)
                .child(Input.new(panel.fbInput).w_full().text_size(12).text_color(t.foreground)),
            )
            .child(
              chipBtn(
                t,
                "caccia-fb-add",
                "+ Aggiungi",
                null,
                (_e, cx) => {
                  cx.spawn(async (cx) => panel.addHintOrFeedback(cx, false));
                },
              ),
            )
            .when(panel.activeAgents().length > 0, (el) =>
              el.child(
                chipBtn(
                  t,
                  "caccia-fb-send",
                  "Invia",
                  "mods/caccia/send.svg",
                  (_e, cx) => {
                    cx.spawn(async (cx) => panel.addHintOrFeedback(cx, true));
                  },
                  { solid: true },
                ),
              ),
            ),
        )
        .when(hints.length > 0 || humanHints.length > 0, (el) =>
          el.child(
            v_flex()
              .gap(4)
              .children([
                ...hints.map((h, i) =>
                  h_flex()
                    .p(6)
                    .gap(6)
                    .rounded(5)
                    .bg(t.surface)
                    .items_start()
                    .child(
                      div()
                        .px(5)
                        .py(1)
                        .rounded(4)
                        .bg(t.raised)
                        .text_size(10)
                        .font_semibold()
                        .text_color(t.working)
                        .flex_none()
                        .child((h.kind || `Aiuto ${i + 1}`).toUpperCase()),
                    )
                    .child(div().flex_1().min_w(0).text_size(11.5).child(h.text))
                    .child(
                      div()
                        .id(`caccia-del-aiuto-${i}`)
                        .px(4)
                        .cursor_pointer()
                        .text_size(11)
                        .text_color(t.dim)
                        .hover((s) => s.text_color(t.foreground))
                        .on_click((_e, cx) => {
                          cx.spawn(async (cx) => panel.removeHintOrAiuto("hints", i, cx));
                        })
                        .child("×"),
                    ),
                ),
                ...humanHints.map((hh, i) =>
                  h_flex()
                    .p(6)
                    .gap(6)
                    .rounded(5)
                    .bg(t.surface)
                    .items_start()
                    .child(
                      div()
                        .px(5)
                        .py(1)
                        .rounded(4)
                        .bg(t.raised)
                        .text_size(10)
                        .font_semibold()
                        .text_color(t.accent)
                        .flex_none()
                        .child(`HINT ${i + 1}`),
                    )
                    .child(div().flex_1().min_w(0).text_size(11.5).child(hh.text))
                    .child(
                      div()
                        .id(`caccia-del-hint-${i}`)
                        .px(4)
                        .cursor_pointer()
                        .text_size(11)
                        .text_color(t.dim)
                        .hover((s) => s.text_color(t.foreground))
                        .on_click((_e, cx) => {
                          cx.spawn(async (cx) => panel.removeHintOrAiuto("human_hints", i, cx));
                        })
                        .child("×"),
                    ),
                ),
              ]),
          ),
        ),
    )

    // V.D.R. Validato unico (parti certe / Ground Truth)
    .child(
      v_flex()
        .gap(5)
        .child(
          sectionHeader(
            t,
            "V.D.R. VALIDATO (UNICO — CERTO)",
            h_flex()
              .gap(4)
              .items_center()
              .child(
                div()
                  .px(5)
                  .py(1)
                  .rounded(4)
                  .bg(t.raised)
                  .text_size(10)
                  .text_color(vdrLines > 30 ? t.blocked : vdrLines > 0 ? t.done : t.dim)
                  .child(`${vdrLines}/30`),
              )
              .child(
                chipBtn(t, "caccia-copy-vdr", "Copia", "mods/caccia/copy.svg", (_e, cx) => {
                  const val = panel.vdrInput.value();
                  if (!val.trim()) {
                    panel.flash("V.D.R. vuoto", cx);
                    return;
                  }
                  cx.write_to_clipboard(val);
                  panel.flash("V.D.R. copiato", cx);
                }),
              )
              .when(panel.activeAgents().length > 0, (el) =>
                el.child(
                  chipBtn(
                    t,
                    "caccia-push-vdr",
                    "⚡ Invia V.D.R.",
                    "mods/caccia/send.svg",
                    (_e, cx) => {
                      cx.spawn(async (cx) => panel.pushVdrToAgent(cx));
                    },
                    { accent: true },
                  ),
                ),
              ),
          ),
        )
        .child(
          div()
            .p(6)
            .rounded(6)
            .border_1()
            .border_color(hasVdr ? t.done : t.input)
            .bg(t.surface)
            .child(Textarea.new(panel.vdrInput).w_full().text_size(12).text_color(t.foreground)),
        ),
    )

    // Deterministic Triage Card
    .child(
      v_flex()
        .gap(6)
        .child(
          sectionHeader(
            t,
            "TRIAGE AUTOMATICO",
            h_flex()
              .gap(4)
              .child(
                chipBtn(
                  t,
                  "caccia-retriage",
                  panel.busy === "triage" ? "Analizzo…" : "Riesegui",
                  "mods/caccia/refresh.svg",
                  (_e, cx) => {
                    cx.spawn(async (cx) => panel.runTriage(cx));
                  },
                ),
              )
              .when(Boolean(clue.triage_path), (el) =>
                el.child(
                  chipBtn(t, "caccia-open-triage", "Apri", "mods/caccia/external.svg", () =>
                    api.openExternal(clue.triage_path),
                  ),
                ),
              ),
          ),
        )
        .children(
          spectrograms.map((sp, i) =>
            v_flex()
              .p(6)
              .gap(4)
              .rounded(6)
              .bg(t.surface)
              .border_1()
              .border_color(t.border)
              .child(
                h_flex()
                  .justify_between()
                  .items_center()
                  .child(div().text_size(11).text_color(t.muted).child(sp.name))
                  .child(chipBtn(t, `caccia-spec-zoom-${i}`, "Zoom", null, () => api.quickLook(sp.abs_path))),
              )
              .child(
                div()
                  .w_full()
                  .h(120)
                  .rounded(4)
                  .overflow_hidden()
                  .cursor_pointer()
                  .on_click(() => api.quickLook(sp.abs_path))
                  .child(image(sp.preview_rel).w_full().h(120)),
              ),
          ),
        )
        .child(
          div()
            .p(8)
            .rounded(6)
            .bg(t.surface)
            .border_1()
            .border_color(t.border)
            .text_size(11.5)
            .text_color(triagePreview ? t.muted : t.dim)
            .child(
              triagePreview
                ? triagePreview.split("\n").slice(0, 18).join("\n")
                : "Premi «Riesegui» per ispezionare testo, acrostici, HEX, PDF, SVG, EXIF o audio.",
            ),
        ),
    );
}
