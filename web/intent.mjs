// V5 only handles file questions. Preserve the original planner for direct commands.
import { columnKey, normalizeQuestionSpacing } from "./files.mjs";
import { filePlan } from "./table.mjs";
import { loadNetwork } from "./network.mjs";

const sheetName = (c) => "`" + c.name + "`";
const cleanPrompt = (s) =>
  normalizeQuestionSpacing(s.trim().replace(/[.?!]+$/, ""));
const intentThreshold = 0.82;
const intentGap = 0.35;
function askAgain(message, choices = [], proposal = null) {
  const err = Error(message);
  err.choices = choices;
  err.proposal = proposal;
  throw err;
}
function splitCondition(question) {
  let quoted = false;
  for (let i = 0; i < question.length; i++) {
    if (question[i] === "`") quoted = !quoted;
    if (!quoted && /^ where /i.test(question.slice(i)))
      return [question.slice(0, i), question.slice(i)];
  }
  return [question, ""];
}
function matchCategory(value, columns) {
  const hits = columns.filter(
    (c) =>
      c.kind === "text" &&
      c.values.some((x) => x.toLowerCase() === value.toLowerCase()),
  );
  return hits.length === 1 ? hits[0] : null;
}
function bindFileFields(raw, columns, model) {
  let [core, tail] = splitCondition(cleanPrompt(raw));
  // Preserve scalar time/category filters for the existing typed compiler.
  const suffix = core.match(
    / (?:in|during|for) ((?:(?! (?:in|during|for) )[^`])+)$/i,
  );
  if (
    suffix &&
    (/^\d{4}$/.test(suffix[1]) ||
      (matchCategory(suffix[1], columns) &&
        !columns.some((c) => columnKey(c.name) === columnKey(suffix[1]))))
  ) {
    core = core.slice(0, -suffix[0].length);
    tail = suffix[0] + tail;
  }
  const fields = [],
    words = [];
  const calendar = core.match(
    / (?:by|per|for each|for every) (month|day|year)$/i,
  );
  let bucket;
  if (
    calendar &&
    !columns.some((c) => columnKey(c.name) === calendar[1].toLowerCase())
  ) {
    if (columns.filter((c) => c.kind === "date").length !== 1)
      askAgain(
        "Specify your date field, for example “Sum Sales by month of Order Date”.",
      );
    bucket = calendar[1].toLowerCase();
    core = core.slice(0, -calendar[0].length);
  }
  const vocab = model.vocab;
  const aliases = new Map();
  for (const c of columns) aliases.set(columnKey(c.name), c);
  for (const c of columns) {
    const k = columnKey(c.name);
    const plural = k.replace(/([^aeiou])y$/, "$1ie") + "s";
    if (!aliases.has(plural)) aliases.set(plural, c);
  }
  const tokens =
    core
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/\bwhat's\b/g, "what is")
      .replace(/\bhow's\b/g, "how is")
      .match(/`[^`]*`|[a-z0-9_\p{L}]+|[^\s]/gu) || [];
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length);
  for (let j = 0; j < tokens.length; ) {
    const w = tokens[j];
    let column,
      width = 1;
    if (w.startsWith("`")) {
      if (!w.endsWith("`") || w.length < 3)
        askAgain("Check your column quotes.");
      column = columns.find(
        (c) => columnKey(c.name) === columnKey(w.slice(1, -1)),
      );
      if (!column) askAgain("I couldn’t find that quoted column in your file.");
    } else {
      for (const alias of names) {
        const n = alias.split(" ").length;
        if (alias === columnKey(w)) {
          column = aliases.get(alias);
          break;
        }
        if (
          n > 1 &&
          j + n <= tokens.length &&
          columnKey(tokens.slice(j, j + n).join(" ")) === alias
        ) {
          column = aliases.get(alias);
          width = n;
          break;
        }
      }
    }
    if (column) {
      fields.push({ c: column, at: words.length });
      words.push("field");
      j += width;
      continue;
    }
    j++;
    if (w === ",") continue;
    if (w === "field" || w === "group" || !Object.hasOwn(vocab, "en:" + w))
      askAgain(
        "I can’t account for “" +
          w +
          "”. Use a column name and add filters with “where”.",
      );
    words.push(w);
  }
  if (
    !words.length ||
    words.length > model.settings.context_length - 2 ||
    fields.length > 2
  )
    askAgain("Try one measure and one grouping per question.");
  if (fields.length === 2 && fields[0].c === fields[1].c)
    askAgain("Choose different columns for the measure and grouping.");
  let value = fields[0],
    group;
  const explicit = fields.filter((f) =>
    /(?:^| )(?:by|per|each|every|each individual)$/.test(
      words.slice(0, f.at).join(" "),
    ),
  );
  if (explicit.length > 1) askAgain("Use one grouping at a time.");
  if (explicit.length === 1) {
    group = explicit[0];
    value = fields.find((f) => f !== group);
  } else if (fields.length === 2) {
    const numeric = fields.filter((f) => f.c.kind === "number");
    if (numeric.length !== 1)
      askAgain("Specify the grouping with “by” and a column name.");
    value = numeric[0];
    group = fields.find((f) => f !== value);
  }
  if (group) words[group.at] = "group";
  if (bucket) {
    if (group) askAgain("Use a date period or a single grouping column.");
    words.push("by", "group");
    group = { c: { name: bucket, kind: "period" } };
  }
  return { words, value: value?.c, group: group?.c, tail };
}

// These checks reject plans. They never select an alternative class.
function protectMeaning(bound) {
  const { words, group, value } = bound,
    q = words.join(" ");
  if (
    words.length > 38 ||
    /\b(?:versus|compare|above|normal|typical|best|good|usual|perform|doing|looking|insights)\b/.test(
      q,
    )
  )
    askAgain(
      "Which calculation should I use? I won’t assume what you mean by a comparison or a value judgment.",
      choiceList(bound),
    );
  if (
    group &&
    value &&
    !/\b(?:by|each|every|per|which|who|what group|group with|top group|bottom group)\b/.test(
      q,
    )
  )
    askAgain("Name the grouping with “by” or “for each”.");
  if (
    /\b(?:what|which) group\b/.test(q) &&
    /\b(?:mean|average|distinct|unique|count|nonempty)\b/.test(q)
  )
    askAgain(
      "Specify the ranking explicitly, for example “Top 1 Region by Average Sales”.",
    );
  if (
    /\b(?:and|or|except|not|than|since|between|before|after|instead|minus|without(?! duplicates)|with no(?! repeats)|ignoring(?! duplicates)|exclude(?! duplicates)|only(?! once))\b/.test(
      q,
    )
  )
    askAgain(
      "I can’t apply every condition. Use one calculation and explicit “where” filters.",
    );
  const families = [
    /\b(?:average|averaged|mean)\b/,
    /\b(?:highest|largest|high|biggest|maximum|peak|greatest|top|most)\b/,
    /\b(?:lowest|smallest|low|minimum|bottom|least|fewest)\b/,
    /\b(?:distinct|unique|different|once)\b/,
  ];
  if (
    families.filter((r) => r.test(q)).length > 1 ||
    (families[0].test(q) && /\b(?:sum|total|combined)\b/.test(q))
  )
    askAgain("There’s more than one calculation here. Ask for one at a time.");
  if (
    /\b(?:by|per|each|every)\b/.test(q) &&
    !group &&
    !/\b(?:per row|each field once|every row)\b/.test(q)
  )
    askAgain("Name the column to group by.");
  if (
    !q.endsWith("filled in") &&
    /\b(?:by|per|for|with|each|only|in|the|where|to the|of|as)\s*$/.test(q)
  )
    askAgain(
      "Part of your calculation is missing. Please finish the question.",
    );
  if (group && /\b(?:all|every) group\b/.test(q) && /\bwhich\b/.test(q))
    askAgain("Ask for either a single winner or all groups.");
}
function choiceList(bound) {
  const { value, group, tail } = bound;
  if (!value || tail || group?.kind === "period") return [];
  return (
    value.kind === "number"
      ? ["Sum", "Average", "Maximum"]
      : ["Count distinct", "Count"]
  ).map(
    (op) =>
      op + " " + sheetName(value) + (group ? " by " + sheetName(group) : ""),
  );
}
function compileIntent(bound, decision, columns) {
  const { value, group, tail, words } = bound;
  const { operation, score, second } = decision;
  const clarify = () =>
    askAgain(
      "Which calculation do you mean? Choose one below or describe it more precisely.",
      choiceList(bound),
      decision,
    );
  if (
    operation === "clarify" ||
    score < intentThreshold ||
    score - second < intentGap
  )
    clarify();
  const column = value ? sheetName(value) : "",
    key = group?.kind === "period" ? group.name : group ? sheetName(group) : "";
  const grouped = key ? " by " + key : "";
  const winner = ["most", "least"].includes(operation);
  const q = words.join(" ");
  if (
    winner &&
    (!value || !group || value.kind !== "number" || group.kind === "period")
  )
    clarify();
  if (
    /\b(?:maximum|minimum|highest|lowest|largest|smallest|biggest|top|bottom|most|least|fewest|greatest|peak)\b/.test(
      q,
    ) &&
    !winner &&
    !["minimum", "maximum"].includes(operation)
  )
    clarify();
  if (/\b(?:average|mean|averaged)\b/.test(q) && operation !== "average")
    clarify();
  if (
    /\b(?:unique|different|distinct|duplicates|once|repeats)\b/.test(q) &&
    !["count", "distinct"].includes(operation)
  )
    clarify();
  if (!winner && group && /\bwhich group\b/.test(q)) clarify();
  if (winner && /\b(?:for each|every|per) group\b/.test(q)) clarify();
  if ((operation === "rows") !== !value) clarify();
  if (!group && words.includes("group")) clarify();
  if (!winner && group && /\b(?:which|who)\b/.test(q)) clarify();
  if (
    winner &&
    /\b(?:recorded value|entry|per row|per record|individual|single)\b/.test(q)
  )
    clarify();
  if (
    (operation === "minimum" || operation === "maximum") &&
    group &&
    /\b(?:total|combined|sum)\b/.test(q)
  )
    clarify();
  if (
    (operation === "count" || operation === "distinct") &&
    /\b(?:total amount|sold|combined)\b/.test(q)
  )
    clarify();
  if (
    value &&
    value.kind !== "number" &&
    !["distinct", "count"].includes(operation)
  )
    clarify();
  const intentMap = {
    sum: "Sum",
    average: "Average",
    minimum: "Minimum",
    maximum: "Maximum",
    count: "Count",
    distinct: "Count distinct",
  };
  let command;
  if (winner)
    command =
      (operation === "most" ? "Top" : "Bottom") +
      " 1 " +
      key +
      " by Sum " +
      column;
  else if (operation === "rows") command = "Count rows" + grouped;
  else command = intentMap[operation] + " " + column + grouped;
  const canonical = command + tail;
  // Only field references we already resolved and the verbatim filter reach SQLite's compiler.
  const plan = filePlan(canonical, columns);
  const label = winner
    ? operation === "most"
      ? "Highest total"
      : "Lowest total"
    : operation;
  return {
    ...plan,
    route: "learned",
    canonical,
    decision,
    words,
    details:
      "The file model chose " +
      label.toLowerCase() +
      ". " +
      plan.details +
      (winner ? " Ties use the grouping column." : ""),
  };
}
export function createSheetPlanner(model, override = null) {
  const classify = override || loadNetwork(model);
  return function planSheet(question, columns) {
    if (
      !question.trim() ||
      question.length > 480 ||
      /[\x00-\x08\x0B-\x1F]/.test(question)
    )
      askAgain("Use one question up to 480 characters.");
    const part = splitCondition(cleanPrompt(question))[0];
    // A scalar extreme for every group is not a request to rank groups.
    const perGroup =
      /\b(?:lowest|highest) .+ (?:each|every|per|by) /i.test(part) &&
      !/\b(?:what|which) \w+ (?:had|has|with)\b/i.test(part) &&
      !/\b(?:lowest|highest) \d+\b/i.test(part);
    let original;
    try {
      if (perGroup) throw Error("Check the grouping and the calculation.");
      const parsed = filePlan(question, columns);
      return { ...parsed, canonical: cleanPrompt(question) };
    } catch (e) {
      if (e.constructor !== Error) throw e;
      original = e;
    }
    let bound;
    try {
      bound = bindFileFields(question, columns, model);
    } catch (e) {
      if (e.constructor !== Error) throw e;
      if (/(?:^|\s)where\s/i.test(question) || /[<>=]/.test(question))
        throw original;
      throw e;
    }
    protectMeaning(bound);
    const { probs, attention } = classify(bound.words);
    const ranking = probs
      .map((p, i) => ({ operation: model.labels[0][i], score: p }))
      .sort((a, b) => b.score - a.score);
    const decision = {
      ...ranking[0],
      second: ranking[1].score,
      runnerUp: ranking[1].operation,
    };
    return { ...compileIntent(bound, decision, columns), attention };
  };
}

// Context is a single successful, visible file command, never raw SQL.
// A follow-up may edit a grouping or a filter, but never silently remove a second filter.
export function expandFollowup(raw, columns, previous) {
  const q = cleanPrompt(raw).replace(/^(?:and |now |then )+/i, "");
  const category = q.match(
    /^(?:what about|how about|just|only|for|filter to|restrict to) (.+?)(?: instead)?$/i,
  );
  const group = q.match(
    /^(?:by|break (?:it|that|this) down by|group (?:it |that )?by|split (?:it |that )?by) (.+?)(?: instead)?$/i,
  );
  const additional = q.match(/^(?:only )?where (.+)$/i);
  const undo =
    /^(?:clear filters|remove (?:the |all )?filters|all rows again)$/i.test(q);
  if (!category && !group && !additional && !undo) return null;
  if (
    category &&
    !matchCategory(category[1], columns) &&
    !/^what about|^how about|^just|^only|^filter to|^restrict to/i.test(q)
  )
    return null;
  if (!previous)
    askAgain(
      "Run a file calculation first. I need a previous result for that follow-up.",
    );
  const [base, tail] = splitCondition(previous);
  if (undo) {
    if (!tail) askAgain("There are no explicit “where” filters to remove.");
    return base;
  }
  if (additional)
    return base + tail + (tail ? " and " : " where ") + additional[1];
  if (group) {
    const c = columns.find(
      (c) => columnKey(c.name) === columnKey(group[1].replace(/^`|`$/g, "")),
    );
    if (!c) askAgain("Choose a grouping column from the current file.");
    if (/^(?:top|bottom|which|what group|show first)/i.test(base))
      askAgain("Start with a total, count or average before changing groups.");
    const fragments = base.split(/(`[^`]+`)/);
    let body = "";
    for (let j = 0; j < fragments.length; j++) {
      const at =
        j % 2 ? -1 : fragments[j].search(/ (?:by|per|for each|grouped by) /i);
      if (at < 0) {
        body += fragments[j];
        continue;
      }
      if (
        /\b(?:in|during|for|ascending|descending|highest first|lowest first)\b/i.test(
          fragments
            .slice(j)
            .join("")
            .replace(/`[^`]+`/g, "")
            .replace(/^ for each /i, " "),
        )
      )
        askAgain(
          "Restate the grouping and keep the time or sorting condition explicit.",
        );
      body += fragments[j].slice(0, at);
      break;
    }
    return body + " by " + sheetName(c) + tail;
  }
  const value = category[1],
    column = matchCategory(value, columns);
  if (!column || /["\r\n]/.test(value))
    askAgain(
      "I can’t identify one matching value. Use “where Column = value”.",
    );
  const clause = sheetName(column) + ' = "' + value + '"';
  if (!tail) return base + " where " + clause;
  if (
    !/ and /i.test(tail) &&
    [column.name, sheetName(column)].some((c) =>
      tail.toLowerCase().startsWith(" where " + c.toLowerCase() + " = "),
    )
  )
    return base + " where " + clause;
  askAgain(
    "That could replace a different filter. Add an explicit “where” condition or clear filters first.",
  );
}
