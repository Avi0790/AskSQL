"use strict";
const $ = (id) => document.getElementById(id);
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const spec = JSON.parse($("spec").textContent),
  composer = JSON.parse($("composer").textContent);
const predict = createRetail(spec, composer);
const intentModel = JSON.parse($("intent").textContent);
const withModel = adaptSheetPlan(createSheetPlanner(intentModel));
const noModel = adaptSheetPlan(
  createSheetPlanner(intentModel, () => ({
    probs: intentModel.labels[0].map((label) => Number(label === "clarify")),
  })),
);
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
// Ties need every row past the last one shown, not the 100-row preview.
function tieNote(sql) {
  const found = findTies(sql, (query) => {
    const result = (activeFile?.db || storeDB).exec(query)[0];
    return { cols: result?.columns ?? [], rows: result?.values ?? [] };
  });
  return tieMessage(found, (value, col) =>
    activeFile ? numeric.format(value) : display(value, col),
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
    const name =
      !activeFile && cols[0] === "order_id" && cols.length === 2
        ? "Order #" + a
        : display(a, cols[0]);
    box.append(el("div", name, "big metric"));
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
    learned: "V5 spreadsheet transformer",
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
  if (out.decision) {
    const d = out.decision;
    note +=
      " The model gave " +
      d.operation +
      " a score of " +
      d.score.toFixed(3) +
      " and the runner-up " +
      d.runnerUp +
      " a score of " +
      d.second.toFixed(3) +
      ". These are model scores, not measured accuracy. The top score must reach 0.82 and lead by at least 0.35. Rules can reject a prediction. They cannot replace the model’s choice on this path.";
  }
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
          !own(
            (out.route === "guided"
              ? spec
              : out.route === "learned"
                ? intentModel
                : composer
            ).vocab,
            "en:" + w,
          ),
      ),
    ),
  );
  $("wordkey").textContent =
    "Brackets mark the sequence boundaries and the placeholders for recognized values." +
    (unknown.length
      ? " Words sharing the unknown token include " + unknown.join(", ") + "."
      : "");
}
// Preview each interpretation with the same planner and database used by Run.
// Previews never replace the last successful calculation or its follow-up context.
function showSalesOptions(error, original) {
  const box = $("salesAnswers");
  const grid = el("div", "", "salesGrid");
  const plan = activeFile
    ? $("modelOn").checked
      ? withModel
      : noModel
    : predict;
  let available = 0;
  for (const [i, question] of error.choices.entries()) {
    const answer = plan(question, activeFile?.columns);
    const { rows, cols } = readRows(answer.sql);
    const row = rows[0],
      value = row?.at(-1);
    if (value == null) continue;
    const title = error.sales.labels[i];
    const key = row.length > 1 && row[0] != null ? row[0] : null;
    let text = key === null ? "" : display(key, cols[0]);
    if (cols[0] === "order_id") text = "Order #" + key;
    if (cols[0] === "month" && /^\d{4}-\d\d$/.test(key)) {
      text = new Intl.DateTimeFormat("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(key + "-01T00:00:00Z"));
    }
    const units = title === "Most units sold";
    const amount =
      (activeFile && typeof value === "number"
        ? numeric.format(value)
        : display(value, cols.at(-1))) + (units ? " units" : "");
    const button = el("button", "");
    button.title = question;
    button.append(
      el("span", title, "salesTitle"),
      el("strong", amount, "metric"),
    );
    if (text) button.append(el("span", text, "salesName"));
    const tie = tieNote(answer.sql);
    if (tie) button.append(el("span", tie, "salesName"));
    button.onclick = () => {
      askSample(question);
      if (!$("output").hidden) {
        const back = questionBtn("← All sales figures", original);
        $("backToSales").replaceChildren(back);
        back.focus({ preventScroll: true });
      }
    };
    grid.append(button);
    available++;
  }
  const heading = el("h2", available ? error.message : "No matching sales");
  const note = el(
    "p",
    error.sales.detail +
      (available
        ? " · Select a figure to see the calculation and SQL."
        : " · Check the dates, filters and blank amounts."),
    "mini",
  );
  box.replaceChildren(heading, note);
  if (available) box.append(grid);
  box.hidden = false;
  if (activeFile) {
    $("methodBadge").className = "tag";
    $("methodBadge").textContent = "Sales";
    $("resolved").textContent = available
      ? "Choose a calculation below."
      : "No sales to compare.";
  }
}
function resetSalesOptions() {
  $("salesAnswers").hidden = true;
  $("salesAnswers").replaceChildren();
  $("backToSales").replaceChildren();
}

function run() {
  resetSalesOptions();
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
    let out;
    $("follow").hidden = true;
    if (activeFile) {
      if (
        activeFile.nested &&
        /^(?:(?:and|now|then) )*(?:by|group|break|split) /i.test(q)
      )
        throw Error(
          "This result uses a total per ID. Open the underlying totals or start a new grouped calculation.",
        );
      const follow = expandFollowup(q, activeFile.columns, activeFile.previous);
      const plan = $("modelOn").checked ? withModel : noModel;
      out = plan(follow || q, activeFile.columns);
      out.follow = Boolean(follow);
    } else out = predict(q);
    $("note").textContent =
      out.details ||
      "Check the measure and filters in the SQL. " +
        (out.sql.includes("'completed'")
          ? "Only completed orders are included. "
          : "") +
        "A query can run and still answer the wrong question.";
    const data = readRows(out.sql);
    if (activeFile) {
      const tracked = !["preview", "ranked rows"].includes(out.label);
      if (tracked && activeFile.previous !== out.canonical) {
        activeFile.before = activeFile.previous;
        activeFile.previous = out.canonical;
        activeFile.nested = Boolean(out.breakdown);
      }
      $("methodBadge").className = "tag" + (out.decision ? " learned" : "");
      $("methodBadge").textContent = out.decision
        ? "Transformer · " + out.decision.operation
        : out.follow
          ? "Follow-up"
          : "Direct instruction";
      $("resolved").textContent = out.canonical;
      setFollowups(out);
    }
    showRows(data, out.label);
    const tie = tieNote(out.sql);
    $("ties").textContent = tie;
    $("ties").hidden = !tie;
    writeSQL(out.sql, $("sql"));
    explain(out);
    $("output").hidden = $("inside").hidden = false;
    current = out.sql;
  } catch (e) {
    if (e.sales) {
      try {
        showSalesOptions(e, q);
        return;
      } catch (previewError) {
        e = previewError;
      }
    }
    $("warning").replaceChildren(
      el("h2", "No result for this question"),
      el("p", e.message),
    );
    if (activeFile) {
      $("methodBadge").textContent = "No query run";
      $("methodBadge").className = "tag";
      $("resolved").textContent = activeFile.previous
        ? "Last successful calculation · " + activeFile.previous
        : "";
      $("warning").querySelector("h2").textContent =
        "Let’s clarify that question";
      if (!$("modelOn").checked)
        $("warning").append(
          el(
            "p",
            "The spreadsheet model is off. Enable it for conversational wording or use a direct instruction.",
            "mini",
          ),
        );
      if (e.proposal && $("modelOn").checked)
        $("warning").append(
          el(
            "p",
            e.proposal.operation === "clarify"
              ? "The model requested clarification."
              : "The model’s suggested calculation did not pass the checks.",
            "mini",
          ),
        );
      for (const choice of e.choices || [])
        $("warning").append(questionBtn(choice));
    }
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
  resetSalesOptions();
  lastTable = null;
  current = "";
  if (activeFile) {
    $("methodBadge").className = "tag";
    $("methodBadge").textContent = "Editing";
    $("resolved").textContent = activeFile.previous
      ? "Previous · " + activeFile.previous
      : "";
  }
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
  if (["#questions", "#sheet-questions", "#evaluation"].includes(location.hash))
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
  const transfer = $("study").value === "transfer";
  const isFile = transfer || $("study").value === "files";
  $("fileBench").hidden = !isFile;
  $("retailBench").hidden = isFile;
  $("evalLabel").textContent = isFile
    ? "Evaluation / File questions"
    : "Evaluation / Two stores";
  if (isFile) {
    renderSheetEvaluation(transfer);
    $("intro").textContent = transfer
      ? "We tested 56 questions on eight fictional spreadsheets. Each question has to work with two sets of rows and column names."
      : "60 spreadsheet questions across customer support, freight and marketing. We test what the trained model changes and how it compares with simpler alternatives.";
    return;
  }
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
  $("load").textContent = "Try in store →";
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
const exampleCsv = exampleSheet();
const orderCsv = [
  "Order ID,Order Date,Region,Item Name,Qty,Revenue",
  "A-01,2025-02-28,East,Desk,4,800",
  "A-02,2025-03-01,West,Lamp,2,120",
  "A-02,2025-03-01,West,Chair,2,430",
  "A-03,2025-03-08,East,Desk,2,500",
  "A-04,2025-03-14,South,Chair,4,720",
  "A-05,2025-03-31,East,Lamp,5,350",
  "A-06,2025-04-01,South,Desk,4,960",
].join("\r\n");
const orderQuestion = "How many orders over $500 in March 2025?";
$("sample").onclick = () =>
  downloadLocal("AskSQL-example.csv", exampleCsv, "text/csv;charset=utf-8");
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
function fileControls(table, instant = false) {
  const { columns, rows } = table;
  const nums = columns.filter((c) => c.kind === "number");
  const metric =
    nums.find((c) => /sales|amount|revenue|total/i.test(c.name)) || nums[0];
  const dim =
    (instant && columns.find((c) => c.name === "Region")) ||
    columns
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
  if (metric && dim) {
    const ask =
      "Which " + tick(dim) + " brought in the most " + tick(metric) + "?";
    options.push(["Ask the model", ask]);
  } else if (metric)
    options.push([
      "Ask the model",
      "What does " + tick(metric) + " add up to?",
    ]);
  else options.push(["Ask the model", "How many records do I have?"]);
  if (instant === "orders") {
    options.splice(
      1,
      options.length - 1,
      ["Orders over $500", orderQuestion],
      ["Count orders", "How many orders in March 2025?"],
      ["Average order", "Average sales per order in March 2025"],
      ["By region", "Total sales by region in March 2025"],
      ["Top product", "Which product sold the most units in March 2025?"],
    );
    $("sampleQuestion").textContent =
      "Each row is an order line. Order A-02 has two lines.";
  } else if (
    date &&
    columns.filter((c) => c.kind === "date").length === 1 &&
    date.examples.length &&
    metric
  ) {
    const [year, month] = date.examples[0].split("-");
    const period =
      new Intl.DateTimeFormat("en-US", {
        month: "long",
        timeZone: "UTC",
      }).format(new Date(year + "-" + month + "-01T00:00:00Z")) +
      " " +
      year;
    options.splice(2, 0, [period, "Sum " + tick(metric) + " in " + period]);
  }
  samples = options;
  if (instant !== "orders")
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
  $("sample").hidden = $("orderExample").hidden = $("instant").hidden = true;
  $("modelOn").checked = true;
  prepareOverview(table, metric, dim, date);
  renderSamples();
  askSample(
    instant === "orders"
      ? orderQuestion
      : instant
        ? "Which Region brought in the most Sales?"
        : samples[0][1],
  );
}
let loadId = 0;
function clearViews() {
  resetSalesOptions();
  $("overview").hidden = $("contextBar").hidden = $("follow").hidden = true;
  $("chartQuery").onclick = null;
  $("chartQuery").title = "";
  for (const id of [
    "measurePick",
    "breakPick",
    "kpis",
    "overviewChart",
    "overviewTitle",
    "chartTitle",
    "finding",
    "follow",
    "resolved",
    "methodBadge",
    "schemaTitle",
  ])
    $(id).replaceChildren();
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
  $("sample").hidden =
    $("orderExample").hidden =
    $("instant").hidden =
    $("open").disabled =
      false;
  if (["#sample", "#orders"].includes(location.hash))
    history.replaceState(null, "", "#lab");
  $("open").textContent = "↑  Open file";
  samples = demoSamples;
  renderSamples();
  askSample(samples[0][1]);
}
async function loadLocal(file, index = 0, instant = false) {
  const token = ++loadId;
  $("orderExample").disabled =
    $("instant").disabled =
    $("open").disabled =
      true;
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
    fileControls(table, instant);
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
      $("orderExample").disabled =
        $("instant").disabled =
        $("open").disabled =
          false;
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
const [header, ...lines] = readDelimited(exampleCsv);
const blindHeader = $("blindRows").createTHead().insertRow();
for (const title of header) blindHeader.append(el("th", title));
const blindBody = $("blindRows").createTBody();
for (const row of lines) {
  const tr = blindBody.insertRow();
  for (const cell of row) tr.append(el("td", cell));
}
let fileStudy = false;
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
    fileStudy ? "AskSQL-sheet-questions.json" : "AskSQL-questions.json",
    JSON.stringify(
      fileStudy
        ? { version: 2, study: "sheet-v5", questions }
        : { version: 1, questions },
      null,
      2,
    ),
    "application/json",
  );
  $("saved").textContent =
    "Your download is ready. Please share the JSON file privately with the person who invited you.";
};
const oldFileReport = JSON.parse($("fileScores").textContent);
const transferReport = JSON.parse($("transferScores").textContent);
let fileReport;
const firstScores = JSON.parse($("pilot").textContent);
const fileMethods = {
  v4: "V4 rules",
  off: "Model off",
  fixed: "Always sum",
  least: "Least likely",
  keywords: "Keywords",
  v5: "V5 transformer",
};
function renderSheetEvaluation(transfer) {
  fileReport = transfer ? transferReport : oldFileReport;
  $("transferGuide").hidden = !transfer;
  $("oldGuide").hidden = transfer;
  const entries = transfer
    ? { v5: "Original v5", off: "Model off", keywords: "Keywords", v51: "V5.1" }
    : fileMethods;
  const { results, cases, answerable, unanswerable, incremental } = fileReport;
  const total = cases.length;
  $("fileBars").replaceChildren();
  $("fileStats").replaceChildren();
  for (const [id, label] of Object.entries(entries)) {
    const s = results[id],
      row = $("fileStats").insertRow();
    for (const value of [
      label,
      s.matched,
      s.wrong,
      s.declined,
      s.safe + " / " + unanswerable,
      s.changedSQL,
    ])
      row.append(el("td", value));
    if (transfer || ["off", "fixed", "keywords", "v5"].includes(id)) {
      const wrap = el("div", "", "barline"),
        track = el("div", "", "track"),
        bar = el("div", "", "fill");
      bar.style.width = (s.matched * 100) / answerable + "%";
      track.append(bar);
      wrap.append(
        el("span", label),
        track,
        el("b", s.matched + "/" + answerable),
      );
      $("fileBars").append(wrap);
    }
  }
  if (transfer) {
    $("fileBreakdown").textContent =
      "The updated parser raised matches from " +
      results.v5.matched +
      " to " +
      results.v51.matched +
      " out of " +
      answerable +
      ". The keyword alternative matched " +
      results.keywords.matched +
      ". The update declined " +
      results.v51.safe +
      " of " +
      unanswerable +
      " requests that needed clarification.";
    $("firstRun").textContent =
      "We used these questions to develop v5.1. The model weights are unchanged. This score covers only the examples here. Independent user testing is pending.";
  } else {
    $("fileBreakdown").textContent =
      "V5 matched " +
      results.v5.matched +
      " of " +
      answerable +
      " answerable questions and declined " +
      results.v5.declined +
      ". It declined " +
      results.v5.safe +
      " of " +
      unanswerable +
      " questions that needed clarification. Turning the model on added " +
      incremental.length +
      " correct answers. A separate keyword classifier tied the model.";
    $("firstRun").textContent =
      "On the first run, v5 and the keyword classifier each matched " +
      firstScores.v5.matched +
      "/" +
      answerable +
      ". We fixed year filters and “filled in” in the shared parser. The results above are replays on those same " +
      total +
      " questions.";
  }
  $("fileCase").replaceChildren(
    ...cases.map((c, i) => new Option(c.key + " · " + c.question, i)),
  );
  $("fileMethod").replaceChildren(
    ...Object.entries(entries).map(([id, label]) => new Option(label, id)),
  );
  $("fileMethod").value = transfer ? "v51" : "v5";
  $("fileCase").value = String(
    transfer
      ? 1
      : cases.findIndex((c) => c.methods.v5.results[0].route === "learned"),
  );
  $("fileCase").onchange = $("fileMethod").onchange = renderSheetCase;
  renderSheetCase();
}
function renderSheetCase() {
  const c = fileReport.cases[$("fileCase").value],
    method = c.methods[$("fileMethod").value],
    a = method.results[0];
  $("fileQuestion").textContent = c.question;
  const verdict = {
    matched: "Matched both tables",
    safe: "Correctly declined",
    wrong: "Different rows",
    declined: "No answer",
    unsafe: "Answered when clarification was needed",
  }[method.verdict];
  $("fileVerdict").textContent =
    verdict + (a.operation ? " · " + a.operation : "");
  const pairText = (items) =>
    items[0] === items[1]
      ? items[0]
      : "Table A · " + items[0] + "\n\nTable B · " + items[1];
  $("fileSql").textContent = pairText(
    method.results.map((r) => r.sql || r.reason),
  );
  $("fileReference").textContent =
    (c.reference && c.references ? pairText(c.references) : c.reference) ||
    "Ask for clarification or decline.";
  const result = (rows) =>
    rows
      .map(
        (values, i) =>
          "Table " +
          (i ? "B" : "A") +
          "   " +
          (values ? JSON.stringify(values) : "No rows issued"),
      )
      .join("\n");
  $("fileActual").textContent = result(method.results.map((r) => r.values));
  $("fileExpected").textContent = c.expected
    ? result(c.expected)
    : "No query expected.";
}
summary();

function questionBtn(label, text = label) {
  const btn = el("button", label, "small");
  btn.title = text;
  btn.onclick = () => askSample(text);
  return btn;
}
function setFollowups(out) {
  const box = $("follow");
  box.replaceChildren();
  box.hidden = true;
  if (
    !activeFile ||
    !out.canonical ||
    out.label === "preview" ||
    out.label === "ranked rows"
  )
    return;
  const cols = activeFile.columns;
  const filter = splitCondition(out.canonical)[1];
  if (out.breakdown)
    box.append(questionBtn("Inspect totals by ID", out.breakdown));
  const category = cols.find(
    (c) => c.kind === "text" && c.values.length > 1 && c.values.length < 40,
  );
  const nextGroup = cols.find(
    (c) =>
      c.kind === "text" &&
      c.values.length > 1 &&
      !out.canonical.toLowerCase().includes(c.name.toLowerCase()),
  );
  if (
    !out.breakdown &&
    /^(?:sum|average|minimum|maximum|count|total) /i.test(out.canonical) &&
    nextGroup &&
    !/\b(in|during|for) \d\d\d\d$/i.test(out.canonical)
  )
    box.append(questionBtn("By " + nextGroup.name));
  if (filter) box.append(questionBtn("Clear filters"));
  else if (category && !/ (?:for|in|during) [^`]+$/i.test(out.canonical)) {
    const value = category.values.find(
      (v) => v.length < 30 && !/["\r\n?!.]/.test(v) && matchCategory(v, cols),
    );
    if (value) box.append(questionBtn("What about " + value + "?"));
  }
  if (activeFile.before)
    box.append(questionBtn("Previous calculation", activeFile.before));
  if (box.childElementCount) {
    box.prepend(el("span", "Follow up"));
    box.hidden = false;
  }
}
function prepareOverview(table, metric, dim, date) {
  const { columns, rows } = table;
  const measures = columns.filter((c) => c.kind === "number");
  const categories = columns.filter((c) => c.kind === "text");
  $("overview").hidden = false;
  $("contextBar").hidden = false;
  $("measurePick").replaceChildren(
    new Option("Row count", "rows"),
    ...measures.map((c) => new Option(c.name, c.i)),
  );
  $("breakPick").replaceChildren(
    new Option("No breakdown", ""),
    ...categories.map((c) => new Option(c.name, c.i)),
    ...columns
      .filter((c) => c.kind === "date")
      .map((c) => new Option("Month · " + c.name, c.i)),
  );
  if (metric) $("measurePick").value = metric.i;
  if (dim || date) $("breakPick").value = (dim || date).i;
  activeFile.count = rows.length;
  renderOverview();
}
function renderOverview() {
  const { columns, db, count } = activeFile;
  const measure = columns[$("measurePick").value],
    dimension = columns[$("breakPick").value];
  const column = measure ? quoteColumn(measure.name) : null;
  const amount = measure ? "SUM(" + column + ")" : "COUNT(*)";
  const value = (v) => (v == null ? "—" : numeric.format(v));
  const cards = $("kpis");
  const cells = columns.reduce((n, c) => n + c.blank, 0);
  cards.replaceChildren();
  const add = (label, v) => {
    const card = el("div");
    card.append(el("span", label, "mini"), el("b", value(v)));
    cards.append(card);
  };
  add("Rows", count);
  $("overviewTitle").textContent =
    (measure ? measure.name : "Row count") + " · all rows";
  if (measure) {
    const [sum, avg] = db.exec(
      "SELECT " + amount + ", AVG(" + column + ") FROM dataset",
    )[0].values[0];
    add("Total", sum);
    add("Average", avg);
    add("Blank values", measure.blank);
  } else {
    add("Columns", columns.length);
    add("Blank cells", cells);
    add("Date columns", columns.filter((c) => c.kind === "date").length);
  }
  $("chartShell").hidden = !dimension;
  const host = $("overviewChart");
  host.replaceChildren();
  $("chartQuery").onclick = null;
  if (!dimension) return;
  const time = dimension.kind === "date";
  const key = quoteColumn(dimension.name);
  const bucket = time ? "substr(" + key + ",1,7)" : key;
  const query =
    "SELECT " +
    bucket +
    ", " +
    amount +
    " FROM dataset GROUP BY 1 ORDER BY " +
    (time ? "1 DESC" : "2 DESC NULLS LAST, 1") +
    " LIMIT " +
    (time ? 12 : 6);
  const rows = db.exec(query)[0]?.values || [];
  if (time) rows.reverse();
  const unit = measure ? measure.name : "Rows";
  const full = measure ? "Sum " + sheetName(measure) : "Count rows";
  const command = time
    ? full + " by month of " + sheetName(dimension)
    : "Top 6 " + sheetName(dimension) + " by " + full;
  $("chartQuery").title = command;
  $("chartQuery").onclick = () => {
    askSample(command);
    $("form").scrollIntoView({ block: "center" });
  };
  $("chartTitle").textContent =
    (time ? "Latest months" : "Leading groups") +
    " · " +
    unit +
    " by " +
    dimension.name;
  const max = Math.max(0, ...rows.map((r) => r[1] ?? 0)),
    min = Math.min(0, ...rows.map((r) => r[1] ?? 0));
  const span = max - min || 1;
  for (const [k, v] of rows) {
    const text = k ?? "Blank";
    const ok =
      k === null ||
      time ||
      (typeof k === "string" && k.length < 120 && !/["\r\n]|\s{2}/.test(k));
    const line = el(ok ? "button" : "div", "", "seriesRow");
    const track = el("span", "", "seriesTrack"),
      bar = el("i", "", v < 0 ? "negative" : "");
    bar.style.left = (100 * (Math.min(0, v) - min)) / span + "%";
    bar.style.width = (100 * Math.abs(v)) / span + "%";
    track.append(bar);
    line.append(el("span", text), track, el("b", value(v)));
    if (ok) {
      const field = sheetName(dimension);
      let where;
      if (k === null) where = field + " is blank";
      else if (time) {
        const [year, month] = k.split("-").map(Number);
        const next =
          month === 12
            ? year + 1 + "-01"
            : year + "-" + String(month + 1).padStart(2, "0");
        where = field + " >= " + k + "-01 and " + field + " < " + next + "-01";
      } else where = field + ' = "' + k + '"';
      const question = "Show first 100 rows where " + where;
      line.title = "Inspect rows · " + text;
      line.onclick = () => {
        askSample(question);
        $("form").scrollIntoView({ block: "center" });
      };
    }
    host.append(line);
  }
  const available = rows.filter(([k, v]) => k != null && v != null);
  let caption = "Select a bar to inspect the underlying rows. ";
  if (time && available.length > 1) {
    const [first, last] = available.slice(-2);
    const delta = last[1] - first[1];
    caption +=
      unit +
      " changed by " +
      (delta > 0 ? "+" : "") +
      value(delta) +
      " between " +
      first[0] +
      " and " +
      last[0] +
      ". Periods may be incomplete.";
  } else if (available.length) {
    const [k, v] = available[0];
    caption += k + " leads the displayed named groups with " + value(v) + ".";
  }
  $("finding").textContent = caption;
}
$("measurePick").onchange = $("breakPick").onchange = renderOverview;
$("modelOn").onchange = () => {
  if (!activeFile || !$("question").value.trim()) return;
  // The last successful follow-up is already expanded. Toggling shouldn't add a filter twice.
  if (
    !$("output").hidden &&
    $("methodBadge").textContent === "Follow-up" &&
    $("resolved").textContent === activeFile.previous
  ) {
    $("question").value = activeFile.previous;
    resizeInput();
  }
  run();
};
function openExample(orders = false) {
  if (!storeDB) return;
  const file = new File(
    [orders ? orderCsv : exampleCsv],
    orders ? "AskSQL-orders.csv" : "AskSQL-example.csv",
    {
      type: "text/csv",
    },
  );
  return loadLocal(file, 0, orders ? "orders" : true);
}
$("instant").onclick = () => openExample();
$("orderExample").onclick = () => openExample(true);

function trySalesLink() {
  const match = location.hash.match(/^#sales-(202[2-5])$/);
  if (!match || activeFile || !storeDB) return false;
  askSample("Most sale in " + match[1]);
  return true;
}
function hashView() {
  if (!["#questions", "#sheet-questions"].includes(location.hash)) {
    switchView(location.hash === "#evaluation");
    if (trySalesLink()) return;
    if (
      ["#sample", "#orders"].includes(location.hash) &&
      storeDB &&
      !activeFile
    )
      openExample(location.hash === "#orders");
    return;
  }
  const spreadsheet = location.hash === "#sheet-questions";
  if (spreadsheet !== fileStudy) {
    $("survey").reset();
    $("saved").textContent =
      "Send the downloaded JSON file to the person who invited you. This page does not submit anything.";
  }
  fileStudy = spreadsheet;
  $("storePrompt").hidden = fileStudy;
  $("filePrompt").hidden = !fileStudy;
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
    $("orderExample").disabled =
      $("instant").disabled =
      $("ask").disabled =
      $("open").disabled =
        false;
    for (const b of $("examples").querySelectorAll("button"))
      b.disabled = false;
    resizeInput();
    if (["#sample", "#orders"].includes(location.hash))
      openExample(location.hash === "#orders");
    else if (!trySalesLink()) run();
  })
  .catch((e) => {
    $("status").textContent = "Database unavailable";
    $("output").hidden = true;
    $("warning").textContent =
      "Download this HTML file and open it directly in a current browser with WebAssembly enabled. " +
      e.message;
    $("warning").hidden = false;
  });
