// Tab 4: Lab — Zero-latency pure JS cipher & encoding workbench.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";

import * as ciphers from "./ciphers.js";

function resultActions(panel, t, idPrefix, decodedText) {
  return h_flex()
    .gap(4)
    .flex_none()
    .child(
      h_flex()
        .id(`${idPrefix}-geo`)
        .h(20)
        .px(6)
        .items_center()
        .rounded(4)
        .cursor_pointer()
        .bg(t.raised)
        .hover((s) => s.bg(t.hover))
        .text_size(10.5)
        .text_color(t.accent)
        .on_click((_e, cx) => panel.sendTextToGeo(decodedText, "search", cx))
        .child("🔍 Geo"),
    )
    .child(
      h_flex()
        .id(`${idPrefix}-copy`)
        .size(20)
        .items_center()
        .justify_center()
        .rounded(4)
        .cursor_pointer()
        .bg(t.raised)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.write_to_clipboard(decodedText);
          panel.flash("Copiato", cx);
        })
        .child(svg("mods/caccia/copy.svg").size(10.5).text_color(t.muted)),
    )
    .when(Boolean(panel.clue), (el) =>
      el.child(
        h_flex()
          .id(`${idPrefix}-note`)
          .h(20)
          .px(6)
          .items_center()
          .rounded(4)
          .cursor_pointer()
          .bg(t.raised)
          .hover((s) => s.bg(t.hover))
          .text_size(10.5)
          .on_click((_e, cx) => {
            panel.insertNoteSnippet(`\n- [LAB] \`${decodedText}\`\n`, cx);
            panel.flash("Aggiunto agli appunti", cx);
          })
          .child("+ Appunti"),
      ),
    );
}

export function renderLabTab(panel, t) {
  const input = panel.labText || "";
  const key = panel.labKey || "";
  const alpha = panel.labAlphabet || "26";
  const res = input.trim()
    ? ciphers.runAllDecoders(input, { key, alphabet: alpha })
    : null;
  const caesarLimit = panel.labShowAllCaesar ? 26 : 6;

  return v_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .child(
      v_flex()
        .p(10)
        .gap(7)
        .border_b(1)
        .border_color(t.border)
        .child(
          h_flex()
            .justify_between()
            .items_center()
            .child(div().text_size(11).font_semibold().text_color(t.muted).child("MINI-LAB DECODIFICA (LIVE)"))
            .child(
              h_flex()
                .gap(4)
                .child(
                  h_flex()
                    .id("caccia-lab-paste")
                    .h(22)
                    .px(7)
                    .gap(4)
                    .items_center()
                    .rounded(5)
                    .cursor_pointer()
                    .bg(t.raised)
                    .hover((s) => s.bg(t.hover))
                    .text_size(11)
                    .on_click((_e, cx) => {
                      const clip = cx.read_from_clipboard();
                      if (clip) {
                        panel.labText = clip;
                        panel.labInput.set_value(clip);
                        cx.notify();
                      }
                    })
                    .child(svg("mods/caccia/paste.svg").size(11))
                    .child("Incolla"),
                )
                .children(
                  ["26", "21"].map((m) => {
                    const on = alpha === m;
                    return h_flex()
                      .id(`caccia-lab-alpha-${m}`)
                      .h(22)
                      .px(7)
                      .items_center()
                      .rounded(5)
                      .cursor_pointer()
                      .text_size(11)
                      .bg(on ? t.selected : t.raised)
                      .text_color(on ? t.foreground : t.muted)
                      .on_click((_e, cx) => {
                        panel.labAlphabet = m;
                        cx.notify();
                      })
                      .child(m === "21" ? "21 IT" : "26 EN");
                  }),
                ),
            ),
        )
        .child(
          div()
            .p(6)
            .rounded(6)
            .border_1()
            .border_color(t.input)
            .bg(t.surface)
            .child(Textarea.new(panel.labInput).w_full().text_size(12.5).text_color(t.foreground)),
        )
        .child(
          h_flex()
            .h(26)
            .px(8)
            .gap(6)
            .items_center()
            .rounded(6)
            .border_1()
            .border_color(t.input)
            .bg(t.surface)
            .child(div().text_size(11).text_color(t.dim).child("Chiave Vigenère:"))
            .child(div().flex_1().min_w(0).child(Input.new(panel.labKeyInput).w_full().text_size(12).text_color(t.foreground))),
        ),
    )
    .child(
      v_flex()
        .id("caccia-lab-body")
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(10)
        .gap(10)
        .when(!res, (el) =>
          el.child(
            div()
              .p(10)
              .text_size(12)
              .text_color(t.dim)
              .child("Scrivi o incolla una stringa per testare istantaneamente Cesare (21/26), Vigenère, Base64, Hex, Binario, Morse, A1Z26 e anagrammi."),
          ),
        )
        .when(Boolean(res), (el) =>
          el
            // Stats card
            .child(
              v_flex()
                .p(8)
                .gap(4)
                .rounded(6)
                .bg(t.surface)
                .border_1()
                .border_color(t.border)
                .child(
                  h_flex()
                    .justify_between()
                    .items_center()
                    .child(
                      div()
                        .text_size(11)
                        .text_color(t.muted)
                        .child(`${res.stats.chars} car · ${res.stats.alphaChars} lett · ${res.stats.words} par`),
                    )
                    .when(res.stats.alphaChars >= 3, (row) =>
                      row.child(
                        h_flex()
                          .id("caccia-lab-anagram-geo")
                          .h(20)
                          .px(7)
                          .items_center()
                          .rounded(4)
                          .cursor_pointer()
                          .bg(t.raised)
                          .hover((s) => s.bg(t.hover))
                          .text_size(10.5)
                          .text_color(t.accent)
                          .on_click((_e, cx) => panel.sendTextToGeo(input.trim(), "anagram", cx))
                          .child("🔍 Anagramma in Geo"),
                      ),
                    ),
                )
                .when(Boolean(res.stats.upper), (row) =>
                  row.child(div().text_size(11).text_color(t.dim).child(`Maiuscole: ${res.stats.upper}`)),
                )
                .when(Boolean(res.stats.lineFirsts && res.stats.lines > 1), (row) =>
                  row.child(div().text_size(11).text_color(t.dim).child(`Acrostico righe: ${res.stats.lineFirsts}`)),
                )
                .when(res.stats.topFreqs.length > 0, (row) =>
                  row.child(div().text_size(10.5).text_color(t.dim).child(`Freq: ${res.stats.topFreqs.join("  ")}`)),
                ),
            )
            // Decoded hits (Base64 / Hex / Binary / Morse / Vigenere / A1Z26)
            .when(res.highlights.length > 0, (box) =>
              box.child(
                v_flex()
                  .gap(5)
                  .child(div().text_size(11).font_semibold().text_color(t.accent).child("DECODIFICHE RILEVATE"))
                  .children(
                    res.highlights.map((h, i) =>
                      v_flex()
                        .p(8)
                        .gap(5)
                        .rounded(6)
                        .bg(t.surface)
                        .border_1()
                        .border_color(t.accent)
                        .child(
                          h_flex()
                            .justify_between()
                            .items_center()
                            .child(div().text_size(10.5).font_semibold().text_color(t.accent).child(h.label))
                            .child(resultActions(panel, t, `caccia-hit-${i}`, h.text)),
                        )
                        .child(div().text_size(12.5).text_color(t.foreground).child(h.text)),
                    ),
                  ),
              ),
            )
            // A1Z26 letters->numbers helper
            .when(Boolean(res.a1z26?.alphaToNum), (box) =>
              box.child(
                div()
                  .px(8)
                  .py(5)
                  .rounded(5)
                  .bg(t.surface)
                  .text_size(11)
                  .text_color(t.muted)
                  .child(`Lettere → Numeri (${alpha}): ${res.a1z26.alphaToNum}`),
              ),
            )
            // Caesar shifts
            .when(res.caesar.length > 0, (box) =>
              box.child(
                v_flex()
                  .gap(5)
                  .child(
                    h_flex()
                      .justify_between()
                      .items_center()
                      .child(div().text_size(11).font_semibold().text_color(t.muted).child(`CIFRARIO DI CESARE (${alpha} lett.)`))
                      .child(
                        h_flex()
                          .id("caccia-lab-all-caesar")
                          .h(20)
                          .px(6)
                          .items_center()
                          .rounded(4)
                          .cursor_pointer()
                          .bg(t.raised)
                          .hover((s) => s.bg(t.hover))
                          .text_size(10.5)
                          .on_click((_e, cx) => {
                            panel.labShowAllCaesar = !panel.labShowAllCaesar;
                            cx.notify();
                          })
                          .child(panel.labShowAllCaesar ? "Top 6" : `Tutti (${res.caesar.length})`),
                      ),
                  )
                  .children(
                    res.caesar.slice(0, caesarLimit).map((c, i) =>
                      h_flex()
                        .p(6)
                        .gap(6)
                        .items_center()
                        .rounded(5)
                        .bg(t.surface)
                        .child(
                          div()
                            .w(34)
                            .flex_none()
                            .text_size(11)
                            .font_semibold()
                            .text_color(i === 0 ? t.accent : t.dim)
                            .child(`+${c.shift}`),
                        )
                        .child(div().flex_1().min_w(0).truncate().text_size(12).child(c.text))
                        .child(resultActions(panel, t, `caccia-cae-${c.shift}`, c.text)),
                    ),
                  ),
              ),
            ),
        ),
    );
}
