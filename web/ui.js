"use strict";
const $ = (id) => document.getElementById(id);
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const spec = JSON.parse($("spec").textContent),
  composer = JSON.parse($("composer").textContent);
const predict = createRetail(spec, composer);
let SQLlib,
  activeFile = null;
const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
const studies = JSON.parse($("scores").textContent);
let storeDB = null,
  current = "";
const demoSamples = [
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
let samples = demoSamples,
  lastTable = null;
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
  if (activeFile && v !== null) return String(v);
  if (v === null) return "NULL";
  if (typeof v !== "number") return String(v);
  if (/_usd$/i.test(k)) return money.format(v);
  return k.endsWith("_id") ? String(v) : numeric.format(v);
}
function writeSQL(q, target) {
  const text = activeFile
    ? q
    : q.replace(
        /'(?:''|[^'])*'| (?:LEFT JOIN|JOIN|WHERE|FROM|GROUP BY|ORDER BY|HAVING|LIMIT|AND) /g,
        (m) =>
          m[0] === "'" ? m : "\n" + (m === " AND " ? "  " : "") + m.slice(1),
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
  const query = (activeFile?.db || storeDB).prepare(sql);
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
  // Quote CSV fields and neutralize spreadsheet formulas.
  const field = (value) => {
    const x = String(value ?? "");
    return (
      '"' +
      (typeof value === "string" && /^\s*[=+\-@\t\r]/.test(x) ? "'" : "") +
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
    (!activeFile || !["preview", "ranked rows"].includes(label)) &&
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
    (!activeFile || !["preview", "ranked rows"].includes(label)) &&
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
    file: "Local file · rules",
    rules: "Retail rules",
    composed: "Rules + experimental proposal",
    guided: "V2 pattern selection",
    fields: "Direct field selection",
  }[out.route];
  const cleanLabel = plain(out.label).replace(/^none · /, "");
  $("origin").textContent = route + " · " + cleanLabel;
  let note =
    out.details ||
    (out.route === "fields"
      ? "The parser chose fields directly from the question. This query uses no neural prediction."
      : out.route === "guided"
        ? "The earlier transformer ranked 69 patterns. The selected pattern was " +
          cleanLabel +
          "."
        : "The experimental v3 transformer proposed " +
          out.axes.join(" · ") +
          ".");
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
  if (!out.details && out.slots.end) note += " The end date is exclusive.";
  if (!out.details && !out.slots.status && out.sql.includes("'completed'"))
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
  lastTable = null;
  $("output").hidden = $("inside").hidden = $("warning").hidden = true;
  $("copy").textContent = "Copy SQL";
  for (const [i, button] of Array.from(
    $("examples").querySelectorAll("button"),
  ).entries())
    button.classList.toggle("current", samples[i][1] === q);
  current = "";
  try {
    const out = activeFile ? filePlan(q, activeFile.columns) : predict(q);
    $("note").textContent =
      out.details ||
      "Check the measure and filters in the SQL. " +
        (out.sql.includes("'completed'")
          ? "Only completed orders are included. "
          : "") +
        "A query can run and still answer the wrong question.";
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
function renderSamples() {
  $("examples").replaceChildren(el("span", "Try a question"));
  for (const [name, q] of samples) {
    const b = el("button", name);
    b.title = q;
    b.disabled = !storeDB;
    b.onclick = () => askSample(q);
    $("examples").append(b);
  }
}
renderSamples();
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
  document.documentElement.classList.remove("blind");
  if (location.hash === "#questions" || location.hash === "#evaluation")
    history.replaceState(null, "", bench ? "#evaluation" : "#lab");
  $("volunteers").hidden = true;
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
    g = d.summary.v4;
  $("intro").textContent =
    d.study === "challenge"
      ? "These 60 AI-written questions were new to v3. We used them during v4 development, so they measure progress on known questions."
      : "This earlier set helped identify failures during development. It measures progress on known tasks.";
  const bars = $("bars");
  bars.replaceChildren();
  for (const [k, title] of [
    ["guided", "V2 guided"],
    ["v3", "V3 hybrid"],
    ["v4", "V4 compiler"],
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
    "V4 matched " +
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
      el("td", v.v4.both + " / " + v.n),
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
  $("load").textContent = "Try in v4 demo →";
  $("load").onclick = () => {
    switchView(false);
    if (activeFile) resetStore();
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
function downloadLocal(name, text, type) {
  const a = el("a");
  const url = URL.createObjectURL(new Blob([text], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}
$("sample").onclick = () =>
  downloadLocal(
    "AskSQL-example.csv",
    [
      "Order Date,Region,Product,Units,Sales",
      "2025-01-05,East,Planter,3,90",
      "2025-01-09,West,Bench,2,260",
      "2025-02-14,West,Planter,4,120",
      "2025-02-26,East,Bench,1,130",
      "2025-03-01,South,Planter,5,150",
      "2025-03-19,East,Planter,2,60",
    ].join("\r\n"),
    "text/csv;charset=utf-8",
  );
const demoIntro = $("guide").textContent,
  demoSource = $("sourceName").textContent;
const tick = (c) => String.fromCharCode(96) + c.name + String.fromCharCode(96);
function updateFields() {
  const op = $("op").value,
    prior = $("field").value;
  const choices = activeFile.columns.filter(
    (c) =>
      op.startsWith("count") ||
      c.kind === "number" ||
      (["minimum", "maximum"].includes(op) && c.kind === "date"),
  );
  $("field").replaceChildren(...choices.map((c) => new Option(c.name, c.i)));
  if (choices.some((c) => String(c.i) === prior)) $("field").value = prior;
  $("field").disabled = op === "rows";
  if (op === "rows") $("field").replaceChildren(new Option("All rows", ""));
}
$("op").onchange = updateFields;
$("buildQuery").onclick = () => {
  const cols = activeFile.columns,
    op = $("op").value;
  const question =
    (op === "rows" ? "Count rows" : op + " " + tick(cols[$("field").value])) +
    ($("group").value ? " by " + tick(cols[$("group").value]) : "");
  askSample(question);
};
function fileControls(table) {
  const { columns, rows } = table;
  const nums = columns.filter((c) => c.kind === "number");
  const metric =
    nums.find((c) => /sales|amount|revenue|total/i.test(c.name)) || nums[0];
  const dim = columns
    .filter((c) => c.kind === "text")
    .sort(
      (a, b) => (a.values.length || Infinity) - (b.values.length || Infinity),
    )[0];
  const date = columns.find((c) => c.kind === "date");
  const options = [
    ["Preview", "Show first 10 rows"],
    ["Row count", "Count rows"],
  ];
  if (metric)
    options.push(
      ["Total", "Sum " + tick(metric)],
      ["Average", "Average " + tick(metric)],
    );
  if (dim) options.push(["Distinct values", "Count distinct " + tick(dim)]);
  if (metric && dim)
    options.push(["Top groups", "Top 5 " + tick(dim) + " by " + tick(metric)]);
  if (dim && !metric)
    options.push(["Group counts", "Count rows by " + tick(dim)]);
  if (date)
    options.push([
      "By month",
      (metric ? "Sum " + tick(metric) : "Count rows") +
        " by month of " +
        tick(date),
    ]);
  samples = options;
  $("sampleQuestion").textContent =
    "Try typing “" +
    options.at(-1)[1] +
    "”. " +
    (metric
      ? "Add a filter such as “where " + tick(metric) + " > 0”."
      : "Use “where " + tick(columns[0]) + " is not blank” to filter.");
  $("schemaTitle").textContent =
    "Inspect " + columns.length + " columns · types, blanks and sample values";
  $("schema").replaceChildren(
    ...columns.map((c) => {
      const tr = el("tr");
      tr.append(
        ...[
          c.name,
          c.kind,
          c.blank,
          c.examples.map((x) => x.slice(0, 60)).join(" · "),
        ].map((x) => el("td", x)),
      );
      return tr;
    }),
  );
  $("columns").open = false;
  for (const opt of $("op").options)
    opt.disabled =
      !nums.length &&
      !opt.value.startsWith("count") &&
      opt.value !== "rows" &&
      !(date && ["minimum", "maximum"].includes(opt.value));
  $("op").value = metric ? "sum" : "rows";
  updateFields();
  if (metric) $("field").value = metric.i;
  $("group").replaceChildren(
    new Option("No grouping", ""),
    ...columns.map((c) => new Option(c.name, c.i)),
  );
  if (dim && dim.values.length && dim.values.length <= 30)
    $("group").value = dim.i;
  $("sourceName").textContent = activeFile.name;
  $("headline").textContent = "Ask your data.";
  $("guide").textContent =
    numeric.format(rows.length) +
    " rows · " +
    columns.length +
    " columns. Use your column names or build a question below.";
  $("question").placeholder = "Ask about your columns";
  $("sheet").hidden = activeFile.book.names.length < 2;
  $("sheet").replaceChildren(
    ...activeFile.book.names.map((n, i) => new Option(n, i)),
  );
  $("sheet").value = activeFile.index;
  $("fileInfo").hidden = $("remove").hidden = false;
  $("sample").hidden = true;
  renderSamples();
  askSample(samples[0][1]);
}
let loadId = 0;
function clearViews() {
  current = "";
  lastTable = null;
  for (const id of [
    "results",
    "sql",
    "note",
    "warning",
    "plan",
    "tokens",
    "attention",
    "wordkey",
    "origin",
    "schema",
    "field",
    "group",
    "sheet",
    "sampleQuestion",
    "fileError",
  ])
    $(id).replaceChildren();
  $("output").hidden =
    $("warning").hidden =
    $("inside").hidden =
    $("fileError").hidden =
      true;
}
function resetStore() {
  ++loadId;
  activeFile?.db.close();
  activeFile = null;
  clearViews();
  $("question").placeholder = "Ask about sales, customers or products";
  $("headline").textContent = "Ask the store.";
  $("sourceName").textContent = demoSource;
  $("guide").textContent = demoIntro;
  $("fileInfo").hidden = $("remove").hidden = $("sheet").hidden = true;
  $("sample").hidden = $("open").disabled = false;
  $("open").textContent = "↑  Open file";
  samples = demoSamples;
  renderSamples();
  askSample(samples[0][1]);
}
async function loadLocal(file, index = 0) {
  const token = ++loadId;
  $("open").disabled = true;
  $("open").textContent = "Reading…";
  $("fileError").hidden = true;
  try {
    const name = file ? file.name : activeFile.name;
    const book = file ? await openTableFile(file) : activeFile.book;
    let table,
      notice = "";
    try {
      table = describeTable(await book.read(index));
    } catch (firstError) {
      if (!file || book.names.length < 2) throw firstError;
      for (let i = 1; i < book.names.length && token === loadId; i++) {
        try {
          table = describeTable(await book.read(i));
          index = i;
          break;
        } catch {
          continue;
        }
      }
      if (!table) throw firstError;
      notice =
        "Opened " +
        book.names[index] +
        ". Couldn’t read the first worksheet. " +
        firstError.message;
    }
    if (token !== loadId) return;
    const db = importTable(SQLlib, table);
    activeFile?.db.close();
    activeFile = { db, book, index, name, columns: table.columns };
    clearViews();
    fileControls(table);
    if (notice) {
      $("fileError").textContent = notice;
      $("fileError").hidden = false;
    }
  } catch (e) {
    if (token !== loadId) return;
    if (activeFile) $("sheet").value = activeFile.index;
    $("fileError").textContent =
      "Couldn’t load the file. " +
      e.message +
      " Still using " +
      (activeFile?.name || "the demo store") +
      ".";
    $("fileError").hidden = false;
  } finally {
    if (token === loadId) {
      $("open").disabled = false;
      $("open").textContent = activeFile ? "↑  Replace file" : "↑  Open file";
    }
  }
}
$("open").onclick = () => $("file").click();
$("file").onchange = () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (file) loadLocal(file);
};
$("sheet").onchange = () => loadLocal(null, Number($("sheet").value));
$("remove").onclick = resetStore;
for (const name of ["dragover", "dragleave", "drop"])
  window.addEventListener(name, (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    document.body.classList.toggle("dragging", name === "dragover");
    if (name === "drop" && storeDB && !$("lab").hidden) {
      if (event.dataTransfer.files.length === 1)
        loadLocal(event.dataTransfer.files[0]);
      else {
        $("fileError").textContent = "Drop one file at a time.";
        $("fileError").hidden = false;
      }
    }
  });
for (let i = 1; i <= 3; i++) {
  const set = el("fieldset");
  set.append(el("legend", "Question " + i, "kicker"));
  for (const [field, title] of [
    ["question", "What do you want to know?"],
    ["intent", "What should the answer include?"],
  ]) {
    const label = el("label", title),
      area = el("textarea");
    area.required = true;
    area.rows = 2;
    area.maxLength = 480;
    area.id = field + i;
    area.autocomplete = "off";
    label.append(area);
    set.append(label);
  }
  $("entries").append(set);
}
$("survey").onsubmit = (e) => {
  e.preventDefault();
  const questions = [1, 2, 3].map((i) => ({
    question: $("question" + i).value.trim(),
    intent: $("intent" + i).value.trim(),
  }));
  if (questions.some((q) => !q.question || !q.intent)) {
    $("saved").textContent = "Fill in all three questions and their meanings.";
    return;
  }
  downloadLocal(
    "AskSQL-questions.json",
    JSON.stringify({ version: 1, questions }, null, 2),
    "application/json",
  );
  $("saved").textContent =
    "Your download is ready. Please share the JSON file privately with the person who invited you.";
};
function hashView() {
  if (location.hash !== "#questions") {
    switchView(location.hash === "#evaluation");
    return;
  }
  $("volunteers").hidden = false;
  $("lab").hidden = $("bench").hidden = true;
  for (const id of ["labTab", "benchTab"])
    $(id).setAttribute("aria-pressed", "false");
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", hashView);
hashView();

initSqlJs({ wasmBinary: bytes($("wasm").textContent) })
  .then((SQL) => {
    SQLlib = SQL;
    storeDB = new SQL.Database(bytes($("db").textContent));
    storeDB.run("PRAGMA query_only=ON");
    $("status").textContent = "Running locally";
    $("ask").disabled = $("open").disabled = false;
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
