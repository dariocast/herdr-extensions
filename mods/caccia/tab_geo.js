// Tab 3: Geo & CAI — Interactive search over places_catalog.jsonl + CAI tile JPEG viewer.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";

import * as api from "./api.js";

const MODES = [
  { id: "search", label: "Cerca", hint: "Cerca toponimo, via o comune…" },
  { id: "anagram", label: "Anagr.", hint: "Lettere esatte (es. lammal)…" },
  { id: "subanagram", label: "Sub-an.", hint: "Lettere disponibili…" },
  { id: "pattern", label: "Pattern", hint: "Regex es. ^c..p.lla$ …" },
  { id: "near", label: "Raggio", hint: "Coordinate lat,lon (es. 40.626,14.375)…" },
];

const CATEGORIES = [
  { id: "", label: "Tutte" },
  { id: "toponimo", label: "Toponimi" },
  { id: "struttura", label: "Strutture" },
  { id: "torre", label: "Torri" },
  { id: "sentiero_cai", label: "Sentieri" },
  { id: "waypoint_cai", label: "Waypoint" },
  { id: "soluzione_2024,soluzione_2025", label: "Storico 24/25" },
];

export function renderGeoTab(panel, t) {
  const results = panel.geoResults ?? [];
  const selected = panel.geoSelected;
  const tile = panel.geoTile;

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
        // Mode selector
        .child(
          h_flex()
            .gap(2)
            .p(2)
            .rounded(6)
            .bg(t.raised)
            .children(
              MODES.map((m) => {
                const on = panel.geoMode === m.id;
                return h_flex()
                  .id(`caccia-geomode-${m.id}`)
                  .flex_1()
                  .h(22)
                  .items_center()
                  .justify_center()
                  .rounded(4)
                  .cursor_pointer()
                  .text_size(11)
                  .bg(on ? t.background : t.raised)
                  .text_color(on ? t.foreground : t.muted)
                  .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
                  .on_click((_e, cx) => {
                    panel.geoMode = m.id;
                    cx.spawn(async (cx) => panel.runGeoSearch(cx));
                  })
                  .child(m.label);
              }),
            ),
        )
        // Main query input
        .child(
          h_flex()
            .h(30)
            .px(8)
            .gap(6)
            .items_center()
            .rounded(6)
            .border_1()
            .border_color(t.input)
            .bg(t.surface)
            .child(svg("mods/caccia/search.svg").size(13).text_color(t.dim))
            .child(div().flex_1().min_w(0).child(Input.new(panel.geoQueryInput).w_full().text_size(12.5).text_color(t.foreground)))
            .when(panel.busy === "geo", (el) =>
              el.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.dim).spin(900)),
            ),
        )
        // Secondary filters (Comune + Length)
        .child(
          h_flex()
            .gap(6)
            .child(
              h_flex()
                .flex_1()
                .min_w(0)
                .h(24)
                .px(7)
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.surface)
                .child(Input.new(panel.geoComuneInput).w_full().text_size(11.5).text_color(t.foreground)),
            )
            .child(
              h_flex()
                .w(78)
                .h(24)
                .px(7)
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.surface)
                .child(Input.new(panel.geoLenInput).w_full().text_size(11.5).text_color(t.foreground)),
            ),
        )
        // Category chips
        .child(
          h_flex()
            .gap(3)
            .flex_wrap()
            .children(
              CATEGORIES.map((c) => {
                const on = panel.geoCategory === c.id;
                return h_flex()
                  .id(`caccia-geocat-${c.id || "all"}`)
                  .h(19)
                  .px(6)
                  .items_center()
                  .rounded(4)
                  .cursor_pointer()
                  .text_size(10.5)
                  .bg(on ? t.selected : t.raised)
                  .text_color(on ? t.foreground : t.muted)
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, cx) => {
                    panel.geoCategory = c.id;
                    cx.spawn(async (cx) => panel.runGeoSearch(cx));
                  })
                  .child(c.label);
              }),
            ),
        ),
    )

    // Results list + Selected Tile Card
    .child(
      v_flex()
        .id("caccia-geo-body")
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(8)
        .gap(6)
        .when(Boolean(panel.geoError), (el) =>
          el.child(div().p(8).text_size(12).text_color(t.blocked).child(panel.geoError)),
        )
        .when(!panel.geoError && panel.geoTotal > 0, (el) =>
          el.child(
            div()
              .px(4)
              .text_size(11)
              .text_color(t.dim)
              .child(`${panel.geoTotal} risultati${panel.geoTotal > results.length ? ` (mostrati ${results.length})` : ""}`),
          ),
        )
        .when(!panel.geoError && results.length === 0, (el) =>
          el.child(
            div()
              .p(12)
              .text_size(12)
              .text_color(t.dim)
              .child("Inserisci una query per cercare tra i 5.166 toponimi, torri, sentieri CAI e strutture."),
          ),
        )
        .children(
          results.map((item, idx) => {
            const isSel = selected && selected.name === item.name && selected.lat === item.lat && selected.lon === item.lon;
            const sub = [
              item.comune,
              item.address,
              item.ele != null ? `${item.ele}m` : null,
              item.distance_m != null ? `[${item.distance_m}m]` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const tiles = item.cai_tiles ?? [];
            return h_flex()
              .id(`caccia-geores-${idx}`)
              .px(8)
              .py(6)
              .gap(8)
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .bg(isSel ? t.selected : t.surface)
              .border_1()
              .border_color(isSel ? t.accent : t.border)
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => {
                cx.spawn(async (cx) => panel.selectGeoResult(item, cx));
              })
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .gap(2)
                  .child(
                    h_flex()
                      .gap(6)
                      .items_center()
                      .child(div().truncate().text_size(12.5).font_semibold().child(item.name))
                      .child(
                        div()
                          .px(4)
                          .py(0.5)
                          .rounded(3)
                          .bg(t.raised)
                          .text_size(9.5)
                          .text_color(t.muted)
                          .flex_none()
                          .child(item.category),
                      ),
                  )
                  .when(Boolean(sub), (el) =>
                    el.child(div().truncate().text_size(11).text_color(t.muted).child(sub)),
                  ),
              )
              .when(tiles.length > 0, (el) =>
                el.child(
                  div()
                    .px(5)
                    .py(1)
                    .rounded(4)
                    .bg(t.raised)
                    .text_size(10)
                    .text_color(t.accent)
                    .flex_none()
                    .child("CAI"),
                ),
              );
          }),
        )
        // Selected place + CAI Tile Preview Card
        .when(Boolean(selected), (el) =>
          el.child(
            v_flex()
              .mt(6)
              .p(9)
              .gap(8)
              .rounded(8)
              .bg(t.surface)
              .border_1()
              .border_color(t.border)
              .child(
                h_flex()
                  .justify_between()
                  .items_center()
                  .gap(6)
                  .child(div().truncate().font_semibold().text_size(12.5).child(selected.name))
                  .child(
                    div()
                      .text_size(10.5)
                      .text_color(t.dim)
                      .child(
                        selected.lat != null && selected.lon != null
                          ? `${selected.lat.toFixed(5)}, ${selected.lon.toFixed(5)}`
                          : "",
                      ),
                  ),
              )
              .child(
                h_flex()
                  .gap(5)
                  .flex_wrap()
                  .when(selected.lat != null && selected.lon != null, (row) =>
                    row.child(
                      h_flex()
                        .id("caccia-geo-near500")
                        .h(22)
                        .px(7)
                        .items_center()
                        .rounded(5)
                        .cursor_pointer()
                        .bg(t.raised)
                        .hover((s) => s.bg(t.hover))
                        .text_size(11)
                        .on_click((_e, cx) => {
                          panel.geoMode = "near";
                          panel.geoQueryInput.set_value(`${selected.lat},${selected.lon}`);
                          cx.spawn(async (cx) => panel.runGeoSearch(cx));
                        })
                        .child("Vicini 1km"),
                    ),
                  )
                  .child(
                    h_flex()
                      .id("caccia-geo-copy")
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
                        const txt = `${selected.name}${selected.comune ? ` (${selected.comune})` : ""} @ ${selected.lat},${selected.lon}`;
                        cx.write_to_clipboard(txt);
                        panel.flash("Coordinate copiate", cx);
                      })
                      .child(svg("mods/caccia/copy.svg").size(11))
                      .child("Copia"),
                  )
                  .when(Boolean(panel.clue), (row) =>
                    row.child(
                      h_flex()
                        .id("caccia-geo-tonotes")
                        .h(22)
                        .px(7)
                        .items_center()
                        .rounded(5)
                        .cursor_pointer()
                        .bg(t.solid)
                        .text_color(t.solid_foreground)
                        .text_size(11)
                        .on_click((_e, cx) => {
                          const txt = `\n- [${selected.category}] **${selected.name}**${selected.comune ? ` (${selected.comune})` : ""} @ ${selected.lat}, ${selected.lon}\n`;
                          panel.insertNoteSnippet(txt, cx);
                          panel.flash("Aggiunto agli appunti", cx);
                        })
                        .child("+ Appunti"),
                    ),
                  ),
              )
              .when(Boolean(tile?.preview_rel), (box) =>
                box
                  .child(
                    h_flex()
                      .justify_between()
                      .items_center()
                      .child(div().text_size(11).text_color(t.muted).child(`Tessera ${tile.id}`))
                      .child(
                        h_flex()
                          .id("caccia-tile-zoom")
                          .h(20)
                          .px(6)
                          .items_center()
                          .rounded(4)
                          .cursor_pointer()
                          .bg(t.raised)
                          .hover((s) => s.bg(t.hover))
                          .text_size(10.5)
                          .on_click(() => api.quickLook(tile.abs_path))
                          .child("Zoom Quick Look"),
                      ),
                  )
                  .child(
                    div()
                      .w_full()
                      .h(210)
                      .rounded(6)
                      .overflow_hidden()
                      .cursor_pointer()
                      .on_click(() => api.quickLook(tile.abs_path))
                      .child(image(tile.preview_rel).w_full().h(210)),
                  ),
              )
              .when(Boolean(tile && !tile.exists), (box) =>
                box.child(
                  div()
                    .p(8)
                    .rounded(5)
                    .bg(t.raised)
                    .text_size(11)
                    .text_color(t.dim)
                    .child(`Tessera ${tile.id} non estratta in locale. Esegui in caccia-harness: python3 scripts/extract_cai_map.py`),
                ),
              ),
          ),
        ),
    );
}
