// Tab 2: Appunti — Shared Markdown scratchpad (notes.md) with live sync & quick chips.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor } from "gpui-base";

const SNIPPETS = [
  { id: "val", label: "+ [VALIDATO]", text: "\n- [VALIDATO] " },
  { id: "ipo", label: "+ [IPOTESI]", text: "\n- [IPOTESI] " },
  { id: "sca", label: "+ [SCARTATO]", text: "\n- [SCARTATO] " },
];

export function renderNotesTab(panel, t) {
  if (!panel.clue) {
    return div()
      .flex_1()
      .min_h(0)
      .p(16)
      .text_size(12.5)
      .text_color(t.muted)
      .child("Crea o seleziona un indizio nella scheda Indizio per aprire il suo scratchpad notes.md.");
  }

  const agents = panel.activeAgents();

  return v_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .track_focus(panel.notesFocus)
    .on_key_down((e, cx) => {
      if (e.keystroke === "cmd-s" || e.keystroke === "ctrl-s" || ((e.modifiers?.platform || e.modifiers?.control) && e.key === "s")) {
        cx.stop_propagation();
        cx.spawn(async (cx) => panel.saveNotes(cx));
      }
    })
    .child(
      h_flex()
        .px(10)
        .py(6)
        .gap(5)
        .items_center()
        .justify_between()
        .border_b(1)
        .border_color(t.border)
        .bg(t.chrome)
        .child(
          h_flex()
            .gap(4)
            .items_center()
            .children(
              SNIPPETS.map((s) =>
                h_flex()
                  .id(`caccia-snip-${s.id}`)
                  .h(22)
                  .px(6)
                  .items_center()
                  .rounded(5)
                  .cursor_pointer()
                  .text_size(10.5)
                  .bg(t.raised)
                  .text_color(t.muted)
                  .hover((st) => st.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => panel.insertNoteSnippet(s.text, cx))
                  .child(s.label),
              ),
            ),
        )
        .child(
          h_flex()
            .gap(5)
            .items_center()
            .child(
              h_flex()
                .id("caccia-notes-save")
                .h(22)
                .px(8)
                .items_center()
                .rounded(5)
                .cursor_pointer()
                .text_size(11)
                .bg(panel.notesDirty ? t.solid : t.raised)
                .text_color(panel.notesDirty ? t.solid_foreground : t.muted)
                .hover((s) => s.opacity(0.9))
                .on_click((_e, cx) => {
                  cx.spawn(async (cx) => panel.saveNotes(cx));
                })
                .child(panel.notesDirty ? "Salva ●" : "Salvato"),
            )
            .when(agents.length > 0, (el) =>
              el.child(
                h_flex()
                  .id("caccia-notes-send")
                  .h(22)
                  .px(8)
                  .gap(4)
                  .items_center()
                  .rounded(5)
                  .cursor_pointer()
                  .text_size(11)
                  .bg(t.raised)
                  .text_color(t.accent)
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, cx) => {
                    cx.spawn(async (cx) => panel.pushNotesToAgent(cx));
                  })
                  .child(svg("mods/caccia/send.svg").size(11))
                  .child("All'IA"),
              ),
            ),
        ),
    )
    .when(panel.notesExternalUpdate, (el) =>
      el.child(
        h_flex()
          .px(10)
          .py(5)
          .justify_between()
          .items_center()
          .bg(t.raised)
          .border_b(1)
          .border_color(t.border)
          .child(div().text_size(11).text_color(t.accent).child("notes.md modificato da un agente su disco."))
          .child(
            h_flex()
              .id("caccia-notes-reload")
              .h(20)
              .px(7)
              .items_center()
              .rounded(4)
              .cursor_pointer()
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .text_size(10.5)
              .on_click((_e, cx) => {
                cx.spawn(async (cx) => panel.reloadNotesFromDisk(cx));
              })
              .child("Ricarica"),
          ),
      ),
    )
    .child(div().flex_1().min_h(0).child(Editor.new(panel.notesEditor).size_full()));
}
