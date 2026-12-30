// V5.1 file vocabulary and filters. Keep the v5 classifier, compiler and controls
// intact. Every rewrite still has to parse as one complete, typed file question.
import { columnKey, mixedNote, quoteColumn } from "./files.mjs";
import { filePlan } from "./table.mjs";

const sheetAliases = [
  [
    "number",
    "sales",
    "revenue",
    "sales amount",
    "sale amount",
    "sales revenue",
    "sales usd",
    "revenue usd",
    "sales ($)",
    "revenue ($)",
  ],
  [
    "number",
    "units",
    "units sold",
    "quantity",
    "quantity sold",
    "qty",
    "qty sold",
  ],
  [
    "number",
    "spend",
    "expenses",
    "expense",
    "expense amount",
    "spending",
    "expenditure",
  ],
  ["number", "hours", "hrs"],
  ["text", "product", "product name", "item", "item name"],
  ["text", "region", "territory", "sales region"],
  ["text", "department", "dept"],
  ["text", "vendor", "vendor name", "supplier", "supplier name"],
  ["text", "customer", "customer name", "client", "client name"],
];
const sheetField = (c) => "`" + c.name + "`";
const sheetKey = (s) =>
  columnKey(s.replace(/^`([^`]+)`$/, "$1").replace(/([a-z])([A-Z])/g, "$1 $2"));
const pluralForm = (key) => key.replace(/([^aeiou])y$/, "$1ie") + "s";
const sheetId = (c) =>
  /(?:^| )(?:sku|id|code|number|no|#)$/.test(sheetKey(c.name));
function requestDetail(message, choices = []) {
  const err = Error(message);
  err.choices = choices;
  throw err;
}
function fieldDictionary(columns) {
  const exact = new Map(),
    aliases = new Map();
  for (const c of columns) {
    const key = sheetKey(c.name);
    const found = exact.get(key) ?? [];
    found.push(c);
    exact.set(key, found);
  }
  for (const [type, ...names] of sheetAliases) {
    const found = columns.filter(
      (c) => c.kind === type && names.includes(sheetKey(c.name)),
    );
    if (!found.length) continue;
    for (const name of names) aliases.set(name, found);
  }
  // Qualified revenue columns are suggestions only. Never infer net vs gross.
  const qualified = columns.filter(
    (c) =>
      c.kind === "number" &&
      /^(gross|net|actual|planned|forecast|budgeted) (sales|revenue)$/.test(
        sheetKey(c.name),
      ),
  );
  for (const term of ["sales", "revenue"]) {
    if (!exact.has(term) && qualified.length)
      aliases.set(term, [...(aliases.get(term) || []), ...qualified]);
  }
  const dictionary = new Map();
  for (const [word, options] of [...aliases, ...exact]) {
    dictionary.set(word, options);
    if (!word.endsWith("s") && !exact.has(pluralForm(word)))
      dictionary.set(pluralForm(word), options);
  }
  const maxWords = Math.max(
    1,
    ...[...dictionary.keys()].map((s) => s.split(" ").length),
  );
  function resolve(name, choose) {
    if (name.startsWith("`"))
      return columns.find(
        (c) => columnKey(c.name) === columnKey(name.slice(1, -1)),
      );
    const options = dictionary.get(sheetKey(name)) || [];
    if (
      options.length > 1 ||
      options.some(
        (c) =>
          qualified.includes(c) && /^(sales|revenue)$/.test(sheetKey(name)),
      )
    ) {
      requestDetail(
        "Which column do you mean by “" +
          name +
          "”? Please choose the field explicitly.",
        choose ? options.slice(0, 6).map((c) => choose(sheetField(c))) : [],
      );
    }
    return options[0];
  }
  function rewrite(s, choice, record) {
    // Longest match first. Preserve quoted names and values, and never touch a predicate's right side.
    const pieces = s.match(/`[^`]*`|"[^"]*"|[^\s]+/g) ?? [],
      out = [];
    for (let i = 0; i < pieces.length; i++) {
      const w = pieces[i];
      if (/^["`]/.test(w)) {
        out.push(w);
        continue;
      }
      let found = false;
      for (let size = Math.min(maxWords, pieces.length - i); size; size--) {
        const phrase = pieces.slice(i, i + size).join(" ");
        if (!dictionary.has(sheetKey(phrase))) continue;
        const c = resolve(phrase, (replacement) =>
          choice(
            [
              ...pieces.slice(0, i),
              replacement,
              ...pieces.slice(i + size),
            ].join(" "),
          ),
        );
        if (!c) continue;
        if (columnKey(phrase) !== columnKey(c.name)) record(phrase, c);
        out.push(sheetField(c));
        i += size - 1;
        found = true;
        break;
      }
      if (!found) out.push(w);
    }
    return out.join(" ");
  }
  return { resolve, rewrite };
}
const calendarNames =
  "january february march april may june july august september october november december".split(
    " ",
  );
function sheetPeriod(s) {
  if (/^\d{4}$/.test(s)) return [s + "-01-01", s + "-12-31"];
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const time = Date.parse(s);
    if (
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== s
    )
      requestDetail("Use a valid calendar date.");
    return [s, s];
  }
  const m = s.toLowerCase().match(/^([a-z]+|q[1-4])\.? (\d{4})$/);
  if (!m) return null;
  const month = calendarNames.findIndex(
    (n) =>
      n === m[1] ||
      n.slice(0, 3) === m[1] ||
      (m[1] === "sept" && n === "september"),
  );
  const quarter =
    m[1].startsWith("q") && m[1].length === 2 && /[1-4]/.test(m[1][1]);
  if (month < 0 && !quarter) return null;
  const first = quarter ? (Number(m[1][1]) - 1) * 3 : month,
    year = Number(m[2]);
  if (year < 1000 || year > 9999)
    requestDetail("Use a four-digit year from 1000 to 9999.");
  const isoDay = (m, d) =>
    new Date(Date.UTC(year, m, d)).toISOString().slice(0, 10);
  return [isoDay(first, 1), isoDay(first + (quarter ? 3 : 1), 0)];
}
function takePeriod(text, columns, tail) {
  const using = text.match(/ using (`[^`]+`|[^`]+)$/i);
  const s = using ? text.slice(0, -using[0].length) : text;
  // Match a terminal date expression only, never strip a dangling qualifier.
  const date =
    "(?:[a-z]+\\.? \\d{4}|q[1-4] \\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{4})";
  const m = s.match(
    new RegExp(
      " (?:between (" +
        date +
        ") and (" +
        date +
        ")|from (" +
        date +
        ") (?:to|through) (" +
        date +
        ")|(?:in|during|for|on) (" +
        date +
        "))$",
      "i",
    ),
  );
  if (!m) return null;
  if (
    m[5] &&
    /^\d{4}$/.test(m[5]) &&
    !using &&
    columns.some((c) => columnKey(c.name) === "year")
  )
    return null;
  const start = sheetPeriod(m[1] || m[3] || m[5]),
    end = sheetPeriod(m[2] || m[4] || m[5]);
  if (!start || !end) return null;
  if (end[1] < start[0])
    requestDetail("The end date comes before the start date.");
  const dates = columns.filter((c) => c.kind === "date");
  const match = using
    ? dates.filter((c) =>
        using[1].startsWith("`")
          ? columnKey(c.name) === columnKey(using[1].slice(1, -1))
          : sheetKey(c.name) === sheetKey(using[1]),
      )
    : dates;
  if (match.length !== 1) {
    requestDetail(
      dates.length
        ? "Which date column should define the time period?"
        : "I need a date column for that time period. Use YYYY-MM-DD dates or Excel dates.",
      dates.slice(0, 6).map((c) => s + " using " + sheetField(c) + tail),
    );
  }
  const name = sheetField(match[0]);
  return {
    core: s.slice(0, m.index),
    filter: name + " >= " + start[0] + " and " + name + " <= " + end[1],
    field: match[0],
    explicit: Boolean(using),
  };
}
// Parse predicates independently, retaining quoted literals with spaces or "and".
function filterClauses(s) {
  const clauses = [];
  let quote = "",
    from = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (
      ch === "`" ||
      ch === '"' ||
      (ch === "'" && (!i || /[\s=]/.test(s[i - 1])))
    ) {
      quote = ch;
      continue;
    }
    if (s.slice(i, i + 5).toLowerCase() === " and ") {
      clauses.push(s.slice(from, i));
      from = i + 5;
      i += 4;
    }
  }
  if (quote) requestDetail("Check your quotation marks.");
  return [...clauses, s.slice(from)];
}
function normalizeFilter(s, dict, record) {
  const m = s.match(
    /^(`[^`]+`|.+?)(?=\s*(?:[<>=!]| (?:are|is|equals|over|above|at least|more than|greater than|less than|below|under|at most) ))(.+)$/i,
  );
  if (!m) return s;
  const c = dict.resolve(m[1]);
  if (!c) return s;
  if (!m[1].startsWith("`") && columnKey(m[1]) !== columnKey(c.name))
    record(m[1], c);
  let op = m[2]
    .trim()
    .replace(
      /^(?:are|is) (?=(?:at least|at most|more than|greater than|less than|above|below|over|under) )/i,
      "",
    )
    .replace(/^are /i, "is ");
  if (c.kind === "number") {
    op = op.replace(
      /(?<=[<>=\s])([+-]?\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/,
      (v) => v.replaceAll(",", ""),
    );
  }
  return sheetField(c) + " " + op;
}
function idRelations(columns) {
  const ids = new Map();
  for (const c of columns) {
    const match = sheetKey(c.name).match(/^([a-z]+) (?:id|number|no|#)$/);
    if (
      !match ||
      columns.some((x) =>
        [match[1], pluralForm(match[1])].includes(sheetKey(x.name)),
      )
    )
      continue;
    if (ids.has(match[1])) ids.set(match[1], null);
    else ids.set(match[1], c);
  }
  return ids;
}
function entityRequest(core, columns, filters, dict, record, period) {
  const ids = idRelations(columns);
  const chooseId = (word) =>
    [...ids].find(
      ([key]) =>
        key === word.toLowerCase() || pluralForm(key) === word.toLowerCase(),
    )?.[1];
  const compare = {
    over: ">",
    above: ">",
    "more than": ">",
    "at least": ">=",
    under: "<",
    below: "<",
    "less than": "<",
    "at most": "<=",
  };
  // Calculate threshold and average on complete per-ID totals, never individual lines.
  const threshold = core.match(
    /^(?:how many|count|number of) orders (?:(?:are|were|worth) |with total (`[^`]+`) )?(over|above|more than|at least|under|below|less than|at most) \$?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/i,
  );
  const avg = core.match(
    /^(?:what (?:is|was) (?:the )?)?(?:average|avg|mean) (?:order value|(.+?) per ([a-z]+))$/i,
  );
  const per = avg?.[2]?.toLowerCase() || "order";
  if ((threshold || avg) && ids.get(per)) {
    const id = ids.get(per),
      amount = dict.resolve(
        threshold?.[1] || avg?.[1] || "sales",
        (field) =>
          (threshold
            ? "Count orders with total " +
              field +
              " " +
              threshold[2] +
              " $" +
              threshold[3] +
              (threshold[4] || "")
            : "Average " + field + " per " + per) + conditions(filters),
      );
    if (!amount || amount.kind !== "number")
      requestDetail("Specify one numeric amount to total per " + per + ".");
    const money = threshold
      ? Number(threshold[3].replaceAll(",", "") + (threshold[4] || ""))
      : null;
    if (
      threshold &&
      (!Number.isFinite(money) || money > Number.MAX_SAFE_INTEGER)
    )
      requestDetail("Use a smaller order threshold.");
    const predicate = [
      ...filters,
      sheetField(id) + " is not blank",
      sheetField(amount) + " is not blank",
    ].join(" and ");
    const breakdown =
      "Sum " +
      sheetField(amount) +
      " by " +
      sheetField(id) +
      " where " +
      predicate;
    const sub = filePlan(breakdown, columns);
    const col = quoteColumn(sub.label),
      label = threshold
        ? "order_count"
        : "average_" +
          sheetKey(amount.name).replaceAll(" ", "_") +
          "_per_" +
          per;
    const sql =
      "SELECT " +
      (threshold ? "COUNT(*)" : "AVG(" + col + ")") +
      " AS " +
      quoteColumn(label) +
      " FROM (" +
      sub.sql.slice(0, -1) +
      ")" +
      (threshold
        ? " WHERE ROUND(" +
          col +
          ", 2) " +
          compare[threshold[2].toLowerCase()] +
          " " +
          money
        : "") +
      ";";
    return {
      sql,
      label,
      route: "file",
      slots: sub.slots,
      breakdown,
      canonical: core + conditions(filters),
      details:
        "First sum " +
        amount.name +
        " per " +
        id.name +
        " across matching rows. Skip blank IDs and amounts. " +
        (threshold
          ? "Count order totals, rounded to cents, " +
            compare[threshold[2].toLowerCase()] +
            " " +
            money +
            "."
          : "Average those totals per ID.") +
        mixedNote(id),
    };
  }
  const winner = core.match(
    /^(?:which|what) (.+?) (?:has|had|received|handled) (?:the )?(most|fewest|least) ([a-z]+)$/i,
  );
  if (winner) {
    const id = chooseId(winner[3]);
    if (!id) return null;
    const group = dict.resolve(winner[1]);
    if (!group || id === group)
      requestDetail("Name a different grouping column from the file.");
    return (
      (winner[2].toLowerCase() === "most" ? "Top" : "Bottom") +
      " 1 " +
      sheetField(group) +
      " by Count distinct " +
      sheetField(id)
    );
  }
  const count = core.match(
    /^(?:how many|count|number of|total number of) (?:unique |distinct |different )?(?:(\w+)[ -]priority )?(?:(\w+) )?(\w+)(?: (?:are|were) (\w+))?(?: (?:by|per|for each) (.+))?$/i,
  );
  if (!count) return null;
  const id = chooseId(count[3]);
  if (!id) return null;
  const status = count[4]?.toLowerCase() === "there" ? null : count[4];
  if (status && count[2]) requestDetail("Please specify the status once.");
  const matchValue = (key, value) => {
    const field = columns.find((c) => sheetKey(c.name) === key);
    if (
      !field ||
      !field.values.some((x) => x.toLowerCase() === value.toLowerCase())
    )
      requestDetail(
        "I can’t match “" + value + "” to a " + key + " in this file.",
      );
    filters.push(sheetField(field) + ' = "' + value + '"');
  };
  if (count[1]) matchValue("priority", count[1]);
  if (count[2] || status) {
    if (period && !period.explicit)
      requestDetail(
        "The current status doesn’t tell me when it changed. To filter by " +
          period.field.name +
          ", confirm that date column.",
        [period.original + " using " + sheetField(period.field) + period.tail],
      );
    matchValue("status", count[2] || status);
  }
  let group = "";
  if (count[5]) {
    const field = dict.resolve(count[5]);
    if (!field || field === id)
      requestDetail("Choose a grouping column from this file.");
    group = " by " + sheetField(field);
  }
  record(count[3], id);
  return "Count distinct " + sheetField(id) + group;
}
function clarifyUnits(core, dict, columns, filters) {
  const match = core.match(
    /^how many (units|items|pieces|products) (?:did we sell|were sold|have we sold)$/i,
  );
  if (!match) return;
  const total = (c) => "Sum " + sheetField(c) + conditions(filters);
  const measure = dict.resolve(
    "units",
    (field) => "Sum " + field + conditions(filters),
  );
  if (measure?.kind === "number" && match[1].toLowerCase() === "units")
    return "Sum " + sheetField(measure);
  const candidates = measure
    ? [measure]
    : columns.filter(
        (c) =>
          c.kind === "number" &&
          /\b(?:units|qty|quantity)\b/.test(sheetKey(c.name)),
      );
  const choices = candidates.slice(0, 5).map(total);
  if (match[1].toLowerCase() !== "units") {
    const item = dict.resolve("product");
    if (item)
      choices.push("Count distinct " + sheetField(item) + conditions(filters));
  }
  requestDetail(
    "Choose which values to total or specify a distinct product count.",
    choices,
  );
}
const conditions = (filters) =>
  filters.length ? " where " + filters.join(" and ") : "";

// Short "most sales" prompts lack a grouping. Build labelled alternatives
// from the actual sheet. All options retain the same dates and predicates.
function sheetSalesRanking(subject, period, tail, columns, dict, plan) {
  let core = period?.core ?? subject;
  const year = !period && columns.find((c) => sheetKey(c.name) === "year");
  const simpleYear = year && core.match(/ (?:in|for|during) (\d{4})$/i);
  if (simpleYear) core = core.slice(0, simpleYear.index);
  const phrase = core.replace(
    /^(?:please )?(?:show (?:me )?|give me |what (?:was|is|were|are) |which was |what's )?(?:the )?/i,
    "",
  );
  const order = phrase.match(
    /^(?:biggest|largest|highest|maximum|max|most expensive|top) (?:single )?(?:order|transaction|purchase)(?: (?:value|total))?(?: by (`[^`]+`|sales|revenue))?$/i,
  );
  const sales = phrase.match(
    /^(most|highest|largest|biggest|top|best|max(?:imum)?) (?:total )?(sales?|revenue|`[^`]+`)(?: by (.+))?$/i,
  );
  if (!order && !sales) return;
  if (
    sales?.[2].startsWith("`") &&
    (sales[1].toLowerCase() !== "most" ||
      !/\b(?:sales?|revenue)\b/.test(sheetKey(sales[2])))
  )
    return;
  const direct =
    order ||
    /^(highest|largest|biggest|maximum|max) (single )?sale$/i.test(phrase);
  const field = order?.[1] || sales?.[2] || "sales";
  const choose = (name) =>
    (direct ? "Largest order by " : "Most ") +
    name +
    (sales?.[3] ? " by " + sales[3] : "") +
    subject.slice(core.length) +
    tail;
  let amount = dict.resolve(/^sale$/i.test(field) ? "sales" : field, choose);
  if (!amount && !field.startsWith("`")) {
    const other = columns.filter(
      (c) =>
        c.kind === "number" &&
        ["sale", "total sales", "total revenue"].includes(sheetKey(c.name)),
    );
    if (other.length > 1)
      requestDetail(
        "Which sales amount should I use?",
        other.map((c) => choose(sheetField(c))),
      );
    amount = other[0];
  }
  if (!amount || amount.kind !== "number")
    requestDetail(
      "I need a numeric sales or revenue column. Check the column names and types in the file preview.",
    );
  const filters = tail
    ? filterClauses(tail.slice(7)).map((s) =>
        normalizeFilter(s, dict, () => {}),
      )
    : [];
  if (period) filters.push(period.filter);
  if (simpleYear) filters.push(sheetField(year) + " = " + simpleYear[1]);
  const metric = sheetField(amount);
  const id = idRelations(columns).get("order");
  const dates = columns.filter((c) => c.kind === "date");
  const date = period?.field || (dates.length === 1 ? dates[0] : null);
  const rank = (key, measure = amount) => {
    const group = typeof key === "string" ? key : sheetField(key);
    const keep = [...filters, sheetField(measure) + " is not blank"];
    if (typeof key !== "string") keep.push(group + " is not blank");
    else if (date) keep.push(sheetField(date) + " is not blank");
    return (
      "Top 1 Sum " + sheetField(measure) + " by " + group + conditions(keep)
    );
  };
  const month = date && "month of " + sheetField(date);
  const largest = id ? rank(id) : "Maximum " + metric + conditions(filters);
  function resolveQuestion(q) {
    const result = plan(q, columns);
    if (id && q === largest)
      result.details =
        "Sum matching " +
        amount.name +
        " lines per " +
        id.name +
        " and show the largest order. Blank IDs and amounts are skipped. Ties use the first order ID.";
    else if (!id && q === largest)
      result.details =
        "Largest single " +
        amount.name +
        " value in a matching row. This file has no unambiguous order ID.";
    return result;
  }
  if (direct) {
    if (order && !id)
      requestDetail(
        "To total a whole order I need an Order ID. You can check the largest individual row instead.",
        [largest],
      );
    return resolveQuestion(largest);
  }
  if (sales[3]) {
    const by = sales[3];
    const key = /^(?:order|orders)$/i.test(by)
      ? id
      : /^month$/i.test(by) && month
        ? month
        : dict.resolve(by);
    if (!key || key === amount)
      requestDetail("Choose a grouping column from this file.");
    return resolveQuestion(rank(key));
  }
  // Only add optional breakdowns that have one clear interpretation.
  function optional(name) {
    try {
      return dict.resolve(name);
    } catch (e) {
      if (!e.choices) throw e;
      return null;
    }
  }
  const product = optional("product");
  const units = optional("units");
  const region = optional("region") || optional("state") || optional("city");
  const options = [[id ? "Largest order" : "Largest single row", largest]];
  if (product && product !== amount)
    options.push(["Top product by sales", rank(product)]);
  if (month) options.push(["Best month by sales", rank(month)]);
  if (
    product &&
    units?.kind === "number" &&
    units !== amount &&
    units !== product
  )
    options.push(["Most units sold", rank(product, units)]);
  if (region && region !== amount)
    options.push(["Top " + sheetKey(region.name) + " by sales", rank(region)]);
  options.push(["Total sales", "Sum " + metric + conditions(filters)]);
  // Validate every filter before offering a preview or changing query history.
  for (const [, q] of options) filePlan(q, columns);
  const err = Error("Which sales figure do you mean?");
  err.choices = options.map(([, q]) => q);
  err.sales = {
    labels: options.map(([label]) => label),
    detail:
      "Sales column · " +
      amount.name +
      (date ? "  /  Date · " + date.name : ""),
  };
  throw err;
}

export function adaptSheetPlan(plan) {
  const cache = new WeakMap();
  return (question, columns) => {
    if (
      !question.trim() ||
      question.length > 480 ||
      /[\x00-\x08\x0b-\x1f]/.test(question)
    )
      requestDetail("Use one question up to 480 characters.");
    const raw = question
      .trim()
      .replace(/[.?!]+$/, "")
      .replace(/\s+/g, " ");
    const parts = raw.match(
      /^((?:`[^`]+`|(?! where )[^`])+?)(?: where (.+))?$/i,
    );
    if (!parts || /\bwhere$/i.test(raw))
      requestDetail("Finish the question and check your column quotes.");
    const tail = parts[2] ? " where " + parts[2] : "";
    let subject = parts[1];
    subject = subject.replace(
      /^((?:most|highest|top|largest|biggest|max(?:imum)?|best) (?:sales?|revenue|order)) (\d{4})$/i,
      "$1 in $2",
    );
    // Accept the time period on either side of an explicit grouping.
    const beforeGroup = subject.match(
      /^(.+)( (?:in|for|during|on) (?:[a-z]+\.? \d{4}|q[1-4] \d{4}|\d{4}-\d{2}-\d{2}|\d{4}))( by .+)$/i,
    );
    if (beforeGroup) subject = beforeGroup[1] + beforeGroup[3] + beforeGroup[2];
    const period = takePeriod(subject, columns, tail);
    if (period) {
      period.original = subject;
      period.tail = tail;
    }
    let core = period?.core ?? parts[1];
    const dict = cache.get(columns) ?? fieldDictionary(columns);
    cache.set(columns, dict);
    const salesAnswer = sheetSalesRanking(
      subject,
      period,
      tail,
      columns,
      dict,
      plan,
    );
    if (salesAnswer) return salesAnswer;
    const asksCount = core.match(
      /^(how many|number of) (.+?)(?: (?:are|were) there)?( (?:by|per|for each) .+)?$/i,
    );
    if (asksCount) {
      const qualifiers =
        (asksCount[3] || "") +
        (period
          ? " where " + period.filter + (parts[2] ? " and " + parts[2] : "")
          : tail);
      const c = dict.resolve(
        asksCount[2],
        (field) => asksCount[1] + " " + field + qualifiers,
      );
      if (c && sheetId(c)) {
        const rest = parts[2]
          ? filterClauses(parts[2]).map((s) =>
              normalizeFilter(s, dict, () => {}),
            )
          : [];
        if (period) rest.push(period.filter);
        const by = asksCount[3]
          ? dict.rewrite(
              asksCount[3],
              (group) =>
                "Count distinct " +
                sheetField(c) +
                " " +
                group +
                conditions(rest),
              () => {},
            )
          : "";
        const answer = plan(
          "Count distinct " +
            sheetField(c) +
            (by ? " " + by : "") +
            conditions(rest),
          columns,
        );
        answer.details +=
          " Count each nonblank identifier once per group. Ask “Count rows” to include repeats.";
        return answer;
      }
      if (c?.kind === "number" && asksCount[1].toLowerCase() === "how many")
        requestDetail(
          "Do you mean the total or the number of filled cells?",
          ["Sum ", "Count "].map((x) => x + sheetField(c) + qualifiers),
        );
    }
    let rejected;
    if (!period) {
      try {
        return plan(question, columns);
      } catch (e) {
        if (e.constructor !== Error) throw e;
        rejected = e;
      }
    }
    const changes = new Set(),
      record = (s, c) => changes.add("“" + s + "” → " + c.name);
    const filters = parts[2]
      ? filterClauses(parts[2]).map((s) => normalizeFilter(s, dict, record))
      : [];
    if (period) filters.push(period.filter);
    // Pull only one unambiguous exact categorical value. Do not reinterpret arbitrary words.
    const category = core.match(/ (in|for|during) ([^`]+)$/i);
    if (category) {
      const value = category[2];
      const hits = columns.filter(
        (c) =>
          c.kind === "text" &&
          c.values.some((v) => v.toLowerCase() === value.toLowerCase()),
      );
      if (
        hits.length === 1 &&
        !/["\r\n]|\b(?:and|or|except)\b|^\d{4}$/i.test(value)
      ) {
        filters.push(sheetField(hits[0]) + ' = "' + value + '"');
        core = core.slice(0, category.index);
      }
    }
    // A dated "what were sales" question asks for a period total, while
    // an explicit "Show Sales" still lists individual values.
    if (
      period &&
      /^what (?:were|was|are|is) (?:the |our )?(?:sales|revenue|expenses|spend)$/i.test(
        core,
      )
    ) {
      core = "Sum " + core.split(" ").at(-1);
    }
    const entity = entityRequest(core, columns, filters, dict, record, period);
    if (entity && typeof entity === "object") return entity;
    const missing = core.match(
      /^(?:how many|count) (?:rows|records|entries) (?:have|with) (?:missing|blank|empty) (.+)$/i,
    );
    let mapped = entity || clarifyUnits(core, dict, columns, filters);
    if (missing) {
      const field = dict.resolve(missing[1]);
      if (!field) requestDetail("Specify the column to check for blank cells.");
      mapped = "Count rows";
      filters.push(sheetField(field) + " is blank");
    }
    if (!mapped) {
      const best = core.match(
        /^(?:which|what) (.+?) (?:is (?:the )?best[ -]selling|sells the most|sold the most)$/i,
      );
      if (best) {
        const group = dict.resolve(best[1]);
        const choices = ["units", "sales"]
          .map((x) => dict.resolve(x))
          .filter((c) => c && c.kind === "number" && group && group !== c);
        if (choices.length)
          requestDetail(
            "Should I rank by quantity or by revenue? Choose the calculation.",
            choices.map(
              (c) =>
                "Top 1 " +
                sheetField(group) +
                " by Sum " +
                sheetField(c) +
                conditions(filters),
            ),
          );
      }
      const words = core
        .replace(
          /^what (?:were|was) (?:the )?(?=(?:sum|total|average|mean|minimum|maximum) )/i,
          "",
        )
        .replace(/\bhave we got\b/i, "have we")
        .replace(/\bif we ignore duplicates$/i, "ignoring duplicates");
      mapped = dict.rewrite(words, (s) => s + conditions(filters), record);
    }
    const command = mapped + conditions(filters);
    if (rejected && command === raw) throw rejected;
    let result;
    try {
      result = plan(command, columns);
    } catch (err) {
      if (err.constructor !== Error) throw err;
      if (
        !period &&
        !entity &&
        !changes.size &&
        rejected &&
        err.choices?.length === 0
      )
        throw rejected;
      throw err;
    }
    if (changes.size)
      result.details += " Matched " + [...changes].join(", ") + ".";
    if (period)
      result.details += " Inclusive dates on " + period.field.name + ".";
    return result;
  };
}
