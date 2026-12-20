"use strict";
const $ = (id) => document.getElementById(id);
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const spec = JSON.parse($("spec").textContent),
  composer = JSON.parse($("composer").textContent);
const { predict } = createEngine(spec, composer);
const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
const studies = JSON.parse($("scores").textContent);
let storeDB = null,
  current = "";
const samples = [
  ["Top dates", "What were the top 5 dates for Garden revenue in 2024?"],
  ["Monthly sales", "Show monthly sales for Audio in Indiana in 2024."],
  [
    "Repeat buyers",
    "Who placed at least five completed orders in Ohio in 2024?",
  ],
  ["Order details", "Show customer name, date and status for order #902."],
  ["Units by city", "Which 5 cities sold the most units in 2024?"],
  ["Customer spend", "How much did Emma O'Neil spend in 2023?"],
];
let lastTable = null;
const el = (tag, text = "", cls = "") => {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = cls;
  return e;
};
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const numeric = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const plain = (s) => s.replaceAll("_", " ").replaceAll(".", " · ");
function display(v, k) {
  if (v === null) return "NULL";
  if (typeof v !== "number") return String(v);
  if (/_usd$/i.test(k)) return money.format(v);
  return k.endsWith("_id") ? String(v) : numeric.format(v);
}
function writeSQL(q, target) {
  const text = q.replace(
    /'(?:''|[^'])*'| (?:LEFT JOIN|JOIN|WHERE|FROM|GROUP BY|ORDER BY|HAVING|LIMIT|AND) /g,
    (m) => (m[0] === "'" ? m : "\n" + (m === " AND " ? "  " : "") + m.slice(1)),
  );
  const tokens = text.split(
    /('(?:''|[^'])*'|\b(?:SELECT|DISTINCT|FROM|AS|ON|USING|JOIN|WHERE|GROUP BY|ORDER BY|AND|OR|DESC|ASC|LIMIT|HAVING|BETWEEN|NOT|EXISTS|IN|LEFT)\b)/g,
  );
  target.replaceChildren(
    ...tokens.map((s, i) =>
      i % 2
        ? el("span", s, s[0] === "'" ? "str" : "kw")
        : document.createTextNode(s),
    ),
  );
}
function readRows(sql) {
  const query = storeDB.prepare(sql);
  try {
    const cols = query.getColumnNames(),
      rows = [];
    while (rows.length <= 100 && query.step()) rows.push(query.get());
    return { cols, rows: rows.slice(0, 100), more: rows.length > 100 };
  } finally {
    query.free();
  }
}
$("csv").onclick = () => {
  if (!lastTable) return;
  // Values come from the included store. Quote CSV fields and neutralize spreadsheet formulas.
  const field = (value) => {
    const x = String(value ?? "");
    return (
      '"' +
      (typeof value === "string" && /^[=+\-@\t\r]/.test(x) ? "'" : "") +
      x.replaceAll('"', '""') +
      '"'
    );
  };
  const content = [lastTable.cols, ...lastTable.rows]
    .map((r) => r.map(field).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  const a = el("a");
  a.href = url;
  a.download = "AskSQL-results.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};
function showRows({ rows, cols, more }, label) {
  lastTable = { rows, cols };
  $("csv").disabled = !rows.length;
  $("resultTitle").textContent = "Query result";

  $("size").textContent =
    (more ? "First 100" : rows.length) + (rows.length === 1 ? " row" : " rows");
  const box = $("results");
  box.replaceChildren();
  if (!rows.length) {
    box.append(
      el("h2", "No rows returned"),
      el("p", "Check the question and the filters in the SQL.", "mini"),
    );
    return;
  }
  if (
    rows.length > 1 &&
    rows.length <= 24 &&
    cols.length === 2 &&
    rows.every(
      (r) => typeof r[0] === "string" && typeof r[1] === "number" && r[1] >= 0,
    ) &&
    !cols[1].endsWith("_id")
  ) {
    const max = Math.max(1, ...rows.map((r) => r[1]));
    const chart = el("div", "", "databar");
    chart.tabIndex = 0;
    const x = cols[0] === "ordered_on" ? "date" : plain(cols[0]);
    box.append(
      el("h3", plain(cols[1]).replace(" usd", " (USD)") + " by " + x, "mini"),
    );
    for (const [k, v] of rows) {
      const track = el("div", "", "rail"),
        inner = el("div");
      inner.style.width = (100 * v) / max + "%";
      track.append(inner);
      chart.append(el("span", k), track, el("strong", display(v, cols[1])));
    }
    box.append(chart);
    return;
  }
  if (
    rows.length === 1 &&
    (cols.length === 1 || (cols.length === 2 && typeof rows[0][1] === "number"))
  ) {
    const [a, b] = rows[0],
      measure = label.split(".").at(-1);
    box.append(el("div", display(a, cols[0]), "big metric"));
    const suffix =
      cols[1] === "total" && ["units", "customers", "orders"].includes(measure)
        ? {
            units: "units sold",
            orders: "distinct orders",
            customers: "distinct customers",
          }[measure]
        : plain(cols[1] || "").replace(" usd", " (USD)");
    if (cols.length === 2)
      box.append(el("div", display(b, cols[1]) + " " + suffix, "tally metric"));
    if (cols.length === 1)
      box.append(el("div", plain(cols[0]).replace(" usd", " (USD)"), "mini"));
    return;
  }
  const wrap = el("div", "", "viewer"),
    table = el("table"),
    head = table.createTHead().insertRow(),
    body = table.createTBody();
  cols.forEach((k) => head.append(el("th", plain(k))));
  for (const row of rows) {
    const tr = body.insertRow();
    row.forEach((v, j) =>
      tr.append(
        el("td", display(v, cols[j]), typeof v === "number" ? "num" : ""),
      ),
    );
  }
  wrap.tabIndex = 0;
  wrap.append(table);
  box.append(wrap);
}
function explain(out) {
  const route = {
    composed: "Composed query",
    guided: "V2 pattern selection",
    fields: "Direct field selection",
  }[out.route];
  const cleanLabel = plain(out.label).replace(/^none · /, "");
  $("origin").textContent = route + " · " + cleanLabel;
  let note =
    out.route === "fields"
      ? "The parser chose fields directly from the question. This query uses no neural prediction."
      : out.route === "guided"
        ? "The earlier transformer ranked 69 patterns. The selected pattern was " +
          cleanLabel +
          "."
        : "The new transformer proposed " + out.axes.join(" · ") + ".";
  if (out.plan) {
    const p = out.plan;
    note +=
      "\nThe SQL builder used " +
      p.metric +
      (p.group !== "none" ? " by " + p.group : "") +
      (p.sort === "high"
        ? " in descending order"
        : p.sort === "low"
          ? " in ascending order"
          : "") +
      (p.limit
        ? " with " + p.limit + " result" + (p.limit > 1 ? "s" : "")
        : "") +
      ".";
    if (p.outer)
      note += " It then calculated " + p.outer + " across those groups.";
    if (p.comparison) note += " A threshold was applied after grouping.";
    note +=
      " The builder checks the question for explicit instructions and can override the model.";
  }
  if (out.slots.end) note += " The end date is exclusive.";
  if (!out.slots.status && out.sql.includes("'completed'"))
    note += " Only completed orders are included.";
  $("plan").textContent = note;
  $("neural").hidden = !out.attention;
  $("tokens").replaceChildren(
    ...Object.entries(out.slots).map(([k, v]) =>
      el(
        "span",
        k + " = " + v + (["low", "high", "cost"].includes(k) ? " cents" : ""),
        "tag",
      ),
    ),
  );
  if (!out.attention) return;
  const t = el("table"),
    header = t.createTHead().insertRow(),
    body = t.createTBody();
  const clean = out.words.map((w) =>
    w.startsWith("vx") ? "[" + w.slice(2) + "]" : w,
  );
  for (const word of ["Head", "[start]", ...clean, "[end]"])
    header.append(el("th", word));
  out.attention.forEach((vector, i) => {
    const row = body.insertRow();
    row.append(el("th", "H" + (i + 1)));
    vector.forEach((v, j) => {
      const td = el("td", (v * 100).toFixed(1) + "%");
      td.title =
        header.cells[j + 1].textContent + " · " + (100 * v).toFixed(3) + "%";
      td.style.backgroundColor =
        "rgba(0,105,81," + (0.04 + 0.96 * Math.sqrt(v)) + ")";
      if (v > 0.27) td.style.color = "#fff";
      row.append(td);
    });
  });
  $("attention").replaceChildren(t);
  const unknown = Array.from(
    new Set(
      out.words.filter(
        (w) =>
          !own((out.route === "guided" ? spec : composer).vocab, "en:" + w),
      ),
    ),
  );
  $("wordkey").textContent =
    "Brackets mark the sequence boundaries and the placeholders for recognized values." +
    (unknown.length
      ? " Words sharing the unknown token include " + unknown.join(", ") + "."
      : "");
}
function run() {
  if (!storeDB) return;
  const q = $("question").value.trim();
  $("output").hidden = $("inside").hidden = $("warning").hidden = true;
  $("copy").textContent = "Copy SQL";
  for (const [i, button] of Array.from(
    $("examples").querySelectorAll("button"),
  ).entries())
    button.classList.toggle("current", samples[i][1] === q);
  current = "";
  try {
    const out = predict(q);
    const data = readRows(out.sql);
    showRows(data, out.label);
    writeSQL(out.sql, $("sql"));
    explain(out);
    $("output").hidden = $("inside").hidden = false;
    current = out.sql;
  } catch (e) {
    $("warning").replaceChildren(
      el("h2", "No result for this question"),
      el("p", e.message),
    );
    $("warning").hidden = false;
  }
}
$("form").onsubmit = (e) => {
  e.preventDefault();
  run();
};
function resizeInput() {
  const q = $("question");
  if (!q.offsetWidth) return;
  q.style.height = "auto";
  q.style.height = q.scrollHeight + "px";
}
window.addEventListener("resize", resizeInput);
$("question").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("form").requestSubmit();
  }
};
$("question").oninput = () => {
  resizeInput();
  $("output").hidden = $("inside").hidden = $("warning").hidden = true;
  for (const b of $("examples").querySelectorAll("button"))
    b.classList.remove("current");
};
function askSample(question) {
  $("question").value = question;
  resizeInput();
  $("question").scrollTop = 0;
  run();
}
for (const [name, q] of samples) {
  const b = el("button", name);
  b.title = q;
  b.disabled = true;
  b.onclick = () => askSample(q);
  $("examples").append(b);
}
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(current);
    $("copy").textContent = "Copied";
  } catch {
    const r = document.createRange(),
      s = window.getSelection();
    r.selectNodeContents($("sql"));
    s.removeAllRanges();
    s.addRange(r);
    $("copy").textContent = "Selected · use Copy";
  }
};
function switchView(bench) {
  $("lab").hidden = bench;
  $("bench").hidden = !bench;
  $("benchTab").setAttribute("aria-pressed", String(bench));
  $("labTab").setAttribute("aria-pressed", String(!bench));
  resizeInput();
  window.scrollTo(0, 0);
}
$("labTab").onclick = () => switchView(false);
$("benchTab").onclick = () => switchView(true);
function outcome(m) {
  return m.both ? "both" : !m.sql ? "skip" : !m.valid ? "invalid" : "wrong";
}
function summary() {
  const d = studies[$("study").value],
    g = d.summary.v3;
  $("intro").textContent =
    d.study === "challenge"
      ? "60 AI-written questions created after v3 was frozen. A question counts only when the full answer matches on both versions of the store."
      : "This earlier set helped identify failures during development. It measures progress on known tasks.";
  const bars = $("bars");
  bars.replaceChildren();
  for (const [k, title] of [
    ["guided", "V2 guided"],
    ["v3", "V3 hybrid"],
  ]) {
    const n = d.summary[k].both,
      bar = el("div", "", "barline"),
      track = el("div", "", "track"),
      fill = el("div", "", "fill");
    const rate = (n * 100) / d.n;
    fill.style.width = rate + "%";
    track.append(fill);
    bar.append(el("span", title), track, el("b", Math.round(rate) + "%"));
    bars.append(bar);
  }
  $("breakdown").textContent =
    "V3 matched " +
    g.both +
    " of " +
    d.n +
    " questions on both stores. It returned " +
    (g.valid - g.both) +
    " runnable queries with wrong results and declined " +
    (d.n - g.issued) +
    " questions.";
  const table = $("splitRows");
  table.replaceChildren();
  for (const [label, v] of Object.entries(d.topics)) {
    const row = table.insertRow();
    row.append(
      el("td", label),
      el("td", v.guided.both + " / " + v.n),
      el("td", v.v3.both + " / " + v.n),
    );
  }
  listCases();
}
let active = [];
function listCases() {
  const d = studies[$("study").value],
    key = $("method").value,
    f = $("filter").value;
  const selected = active[$("case").selectedIndex]?.id;
  active = d.cases.filter((c) => f === "all" || outcome(c.methods[key]) === f);
  $("case").replaceChildren(
    ...active.map(
      (r, i) => new Option(r.id.split("-").at(-1) + " · " + r.question, i),
    ),
  );
  const match = active.findIndex((r) => r.id === selected);
  if (match >= 0) $("case").selectedIndex = match;
  for (const id of ["prev", "next", "case"]) $(id).disabled = !active.length;
  $("inspect").hidden = !active.length;
  if (!active.length) {
    $("position").textContent = "No cases match this filter.";
    return;
  }
  renderCase();
}
function preview(id, rows, second, count) {
  const panel = $(id);
  panel.replaceChildren();
  if (count === null) {
    panel.append(el("p", "No rows to compare.", "mini"));
    return;
  }
  panel.append(
    el("p", "Store A · " + count + (count === 1 ? " row" : " rows"), "mini"),
    el("code", JSON.stringify(rows)),
  );
  if (second)
    panel.append(
      el("p", "Store B · preview", "mini"),
      el("code", JSON.stringify(second)),
    );
  else
    panel.append(
      el("p", "The first comparison failed. No second run was needed.", "mini"),
    );
}
function renderCase() {
  const i = $("case").selectedIndex,
    c = active[i],
    m = c.methods[$("method").value];
  $("position").textContent = i + 1 + " of " + active.length + " selected";
  $("topic").textContent = c.id + " / " + c.topic;
  $("verdict").className = m.both ? "" : "bad";
  $("verdict").textContent = {
    both: "Matched both",
    wrong: m.match ? "Matched only store A" : "Different rows",
    invalid: "SQL error",
    skip: "No query",
  }[outcome(m)];
  $("questionText").textContent = c.question;
  $("guess").textContent = m.sql || m.reason || "No SQL generated.";
  if (m.error) $("guess").textContent += "\n\n" + m.error;
  $("gold").textContent = c.sql;
  preview("guessPreview", m.preview, m.second_preview, m.count);
  preview("goldPreview", c.expected, c.alternate, c.count);
  $("load").textContent = "Try with v3 →";
  $("load").onclick = () => {
    switchView(false);
    askSample(c.question);
  };
}
$("study").onchange = summary;
$("method").onchange = $("filter").onchange = listCases;
$("case").onchange = renderCase;
for (const [id, step] of [
  ["prev", -1],
  ["next", 1],
])
  $(id).onclick = () => {
    $("case").selectedIndex =
      ($("case").selectedIndex + step + active.length) % active.length;
    renderCase();
  };
summary();
for (let i = 0; i < 40; i++) {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    "M 0 " +
      (244 + i * 3) +
      " C 192 " +
      (246 - i * 4) +
      " 272 " +
      (0 + i * 6) +
      " 406 " +
      (116 + i * 2) +
      " S 612 " +
      (40 + i * 3) +
      " 710 " +
      (-10 + i * 3),
  );
  path.setAttribute("stroke", "#a5e9aa");
  path.setAttribute("opacity", String(0.43 - i * 0.009));
  path.setAttribute("fill", "none");
  $("art").append(path);
}
initSqlJs({ wasmBinary: bytes($("wasm").textContent) })
  .then((SQL) => {
    storeDB = new SQL.Database(bytes($("db").textContent));
    storeDB.run("PRAGMA query_only=ON");
    $("status").textContent = "Running locally";
    $("ask").disabled = false;
    for (const b of $("examples").querySelectorAll("button"))
      b.disabled = false;
    resizeInput();
    run();
  })
  .catch((e) => {
    $("status").textContent = "Database unavailable";
    $("output").hidden = true;
    $("warning").textContent =
      "Download this HTML file and open it directly in a current browser with WebAssembly enabled. " +
      e.message;
    $("warning").hidden = false;
  });
