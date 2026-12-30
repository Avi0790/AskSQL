import { columnKey, groupColumn, mixedNote, quoteColumn } from "./files.mjs";

// A small whole-question grammar for one file. Recognition must consume the
// request. Only a known column, a typed literal or a finite operator can enter SQL.
export function filePlan(raw, columns) {
  const stop = (message) => {
    throw Error(message);
  };
  const invalid = () =>
    stop(
      "I couldn’t use the entire question. Try a suggested question or build one from the columns. Use “where” to add a filter.",
    );
  if (
    !raw.trim() ||
    raw.length > 480 ||
    /[\0-\x1f]/.test(raw.replace(/[\r\n\t]/g, " "))
  )
    invalid();
  const name = (c) => quoteColumn(c.name);
  const lit = (s) => "'" + s.replaceAll("'", "''") + "'";
  const find = (s, strict = true) => {
    s = s.trim();
    const quoted = s.startsWith("`") && s.endsWith("`");
    const key = columnKey(quoted ? s.slice(1, -1) : s);
    let c = columns.find((x) => columnKey(x.name) === key);
    if (!c && !quoted)
      c = columns.find(
        (x) =>
          columnKey(x.name) + "s" === key ||
          (key.endsWith("ies") && columnKey(x.name) === key.slice(0, -3) + "y"),
      );
    if (!c && strict)
      stop(
        "I can’t match “" +
          s +
          "” to a column. Use a name from the table preview.",
      );
    return c;
  };
  const dateField = () => {
    const ds = columns.filter((c) => c.kind === "date");
    if (ds.length !== 1)
      stop(
        "Specify one date field. Use “where Order Date >= 2024-01-01” or group by “month of Order Date”.",
      );
    return ds[0];
  };
  function limit(v) {
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 1 || n > 100)
      stop("Choose a result limit between 1 and 100.");
    return n;
  }
  // Split only outside quoted field names and quoted values.
  function parts(s, pattern) {
    let begin = 0,
      quote = "",
      sections = [];
    for (let i = 0; i < s.length; i++) {
      if (quote) {
        if (s[i] === quote) quote = "";
        continue;
      }
      if (
        s[i] === "`" ||
        s[i] === '"' ||
        (s[i] === "'" && (!i || /\s|=/.test(s[i - 1])))
      ) {
        quote = s[i];
        continue;
      }
      if (s[i] !== " ") continue;
      const next = s.slice(i).match(pattern);
      if (next) {
        sections.push(s.slice(begin, i));
        begin = i + next[0].length;
        i = begin - 1;
      }
    }
    if (quote) stop("Check your quotation marks.");
    return [...sections, s.slice(begin)];
  }
  let q = raw
    .trim()
    .replace(/[.?!]+$/, "")
    .replace(/\s+/g, " ")
    .replace(
      /^(please )?(?:(?:can |could )?you )?(?:give me |show (?:me )?|list |find |calculate |what(?: is| are|’s|'s) |tell me )?(?:the )?/i,
      "",
    );
  let [main, where, ...extra] = parts(q, /^ (?:where|with) /i);
  if (extra.length) invalid();
  const filters = [];
  const comparison = {
    "more than": ">",
    over: ">",
    above: ">",
    "greater than": ">",
    "at least": ">=",
    "less than": "<",
    below: "<",
    under: "<",
    "at most": "<=",
    is: "=",
    equals: "=",
    "is not": "!=",
  };
  const filter = (expr) => {
    if (parts(expr, /^ or /i).length > 1) invalid();
    const blank = expr.match(/^(.+?) is (not )?(?:empty|blank|null|missing)$/i);
    if (blank)
      return name(find(blank[1])) + (blank[2] ? " IS NOT NULL" : " IS NULL");
    const m = expr.match(
      /^(.+?)(?:\s*(>=|<=|!=|=|<|>)\s*| (is not|is|equals|more than|over|above|greater than|at least|less than|below|under|at most) )(.+)$/i,
    );
    if (!m)
      stop(
        "Use a full filter such as “where Region = West” or “where Sales > 500”.",
      );
    const c = find(m[1]),
      op = m[2] || comparison[m[3].toLowerCase()];
    let v = m[4].trim();
    const quoted = v.match(/^(['"])(.*)\1$/);
    if (quoted) v = quoted[2];
    else if (
      /\b(?:and|or|where|by|limit|per|except|excluding|order|sorted|for|during)\b|[<>=;]/i.test(
        v,
      )
    )
      invalid();
    if (!v) invalid();
    if (c.kind === "number") {
      v = v.replace(/^\$(?=\d)/, "");
      if (
        !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(v) ||
        !Number.isFinite(+v) ||
        Math.abs(+v) > Number.MAX_SAFE_INTEGER
      )
        stop("Use a plain number in this filter.");
      return name(c) + " " + op + " " + Number(v);
    }
    if (c.kind === "date") {
      if (
        !/^\d{4}-\d\d-\d\d$/.test(v) ||
        !Number.isFinite(Date.parse(v)) ||
        new Date(v).toISOString().slice(0, 10) !== v
      )
        stop("Use a valid date formatted as YYYY-MM-DD.");
      return "substr(" + name(c) + ",1,10) " + op + " " + lit(v);
    }
    if (!["=", "!="].includes(op))
      stop(
        "This column is text. Try = or !=, or check the numbers in your file.",
      );
    if (
      !quoted &&
      c.values.length &&
      !c.values.some((s) => s.toLowerCase() === v.toLowerCase())
    )
      stop(
        "I couldn’t match “" +
          v +
          "” to " +
          c.name +
          ". Use quotes to filter for a literal value.",
      );
    return name(c) + " COLLATE NOCASE " + op + " " + lit(v);
  };
  if (where) filters.push(...parts(where, /^ and /i).map(filter));
  let chunk = parts(main, /^ (?:in|during|for(?! each )) /i);
  if (chunk.length > 1 && !find(main, false)) {
    main = chunk.shift();
    for (const phrase of chunk) {
      if (/^\d{4}$/.test(phrase)) {
        const year = columns.find((c) => columnKey(c.name) === "year");
        filters.push(
          (year ? name(year) : "substr(" + name(dateField()) + ",1,4)") +
            " = " +
            lit(phrase),
        );
      } else if (/[=><]| (?:is|equals) /i.test(phrase))
        filters.push(filter(phrase));
      else {
        const options = columns.filter(
          (c) =>
            c.kind === "text" &&
            c.values.some((v) => v.toLowerCase() === phrase.toLowerCase()),
        );
        if (options.length !== 1)
          stop("Use an explicit column and value after “where”.");
        filters.push(name(options[0]) + " COLLATE NOCASE = " + lit(phrase));
      }
    }
  }
  const source =
    " FROM dataset" + (filters.length ? " WHERE " + filters.join(" AND ") : "");
  function result(sql, label, info) {
    return {
      sql: sql + ";",
      route: "file",
      label,
      details: info,
      slots: filters.length ? { filter: filters.join(" AND ") } : {},
    };
  }
  let m = main.match(
    /^(?:(?:first|top) (\d+) )?(?:all |preview )?(?:rows|records|data|table|everything|preview|\*)$/i,
  );
  if (m) {
    const n = limit(m[1] || 100);
    return result(
      "SELECT *" + source + " LIMIT " + n,
      "preview",
      "First " + n + " matching rows in input order.",
    );
  }
  let by,
    measure,
    order = "",
    take = "",
    direction = "",
    time = "";
  const sort = main.match(
    / (ascending|descending|highest first|lowest first)$/i,
  );
  if (sort) {
    direction = /ascending|lowest/i.test(sort[1]) ? "ASC" : "DESC";
    main = main.slice(0, -sort[0].length);
  }
  const top = main.match(/^(top|bottom|highest|lowest) (?:(\d+) )?(.+)$/i);
  if (top) {
    order = /top|highest/i.test(top[1]) ? "DESC" : "ASC";
    take = " LIMIT " + limit(top[2] || 1);
    main = top[3];
  }
  m = main.match(
    /^(?:which |what )?(.+?) (?:has|had|with|generated|earned|made|is) (?:the )?(highest|most|lowest|least|largest|smallest) (.+)$/i,
  );
  if (m && !top) {
    by = m[1];
    measure = m[3];
    order = /highest|most|largest/i.test(m[2]) ? "DESC" : "ASC";
    take = " LIMIT 1";
  } else {
    const groups = parts(main, /^ (?:by|per|grouped by|for each) /i);
    if (groups.length > 2) invalid();
    [measure, by] = groups;
    if (
      top &&
      by &&
      find(measure, false) &&
      (!find(by, false) || find(by, false).kind === "number")
    )
      [measure, by] = [by, measure];
    // "Top 3 regions by sales" groups by region. "Top 3 sales by region" is also accepted.

    if (top && !by) {
      const c = find(measure);
      if (c.kind === "text")
        stop(
          "Choose a numeric field for ranking, such as “top 5 Region by Sales”.",
        );
      if (direction && order !== direction) invalid();
      const cond =
        (filters.length ? " AND " : " WHERE ") + name(c) + " IS NOT NULL";
      return result(
        "SELECT *" +
          source +
          cond +
          " ORDER BY " +
          name(c) +
          " " +
          order +
          take,
        "ranked rows",
        "Individual rows sorted by " +
          c.name +
          ". Missing values are excluded.",
      );
    }
  }
  const timed = measure.match(/^(daily|monthly|yearly|annual) (.+)$/i);
  if (timed) {
    if (by) invalid();
    by = { daily: "day", monthly: "month", yearly: "year", annual: "year" }[
      timed[1].toLowerCase()
    ];
    measure = timed[2];
    time = by;
  }
  if (direction && order && direction !== order) invalid();
  order = order || direction;
  let key = "",
    groupBy = "1",
    dimension = "",
    note = "";
  if (by) {
    const direct = time ? null : find(by, false),
      period = by.match(/^(year|month|day)(?: of (.+))?$/i);
    if (direct) {
      ({ shown: key, by: groupBy } = groupColumn(direct));
      note = mixedNote(direct);
      dimension = direct.name;
    } else if (period) {
      const field = period[2] ? find(period[2]) : dateField();
      if (field.kind !== "date")
        stop("Choose a date column, using ISO dates for CSV.");
      dimension = period[1].toLowerCase();
      key =
        "substr(" +
        name(field) +
        ", 1, " +
        { day: 10, month: 7, year: 4 }[dimension] +
        ")";
    } else find(by);
  }
  let alias, expression, detail;
  if (
    /^(?:(?:how many|number of|count|total|count of|total number of)(?: (?:rows|records|entries|lines))?|row count|count\(\*\))$/i.test(
      measure,
    )
  ) {
    alias = "row_count";
    expression = "COUNT(*)";
    detail = "Count all matching rows.";
  } else {
    const agg = measure.match(
      /^(how many distinct|how many unique|number of distinct|count of distinct|count distinct|count unique|distinct count|distinct|unique|how many|number of|count|sum|total|average|mean|avg|min|minimum|max|maximum)(?: of)? (.+)$/i,
    );
    const c = find(agg ? agg[2] : measure),
      op = agg ? agg[1].toLowerCase() : null;
    if (!op && !by) {
      if (order) invalid();
      return result(
        "SELECT " + name(c) + source + " LIMIT 100",
        "column",
        "First 100 values of " + c.name + ".",
      );
    }
    const fn = /distinct|unique/.test(op)
      ? "COUNT(DISTINCT "
      : /count|how many|number of/.test(op)
        ? "COUNT("
        : /avg|mean|average/.test(op)
          ? "AVG("
          : /^min/.test(op)
            ? "MIN("
            : /^max/.test(op)
              ? "MAX("
              : "SUM(";
    if (
      c.kind !== "number" &&
      !fn.startsWith("COUNT") &&
      !(c.kind === "date" && /^(MIN|MAX)/.test(fn))
    )
      stop(
        "“" +
          c.name +
          "” isn’t numeric. Try “count distinct `" +
          c.name +
          "`” or check your file.",
      );
    const distinct = fn.includes("DISTINCT") && c.mixed;
    expression = fn + name(c) + (distinct ? " COLLATE NOCASE)" : ")");
    if (distinct && !note.startsWith(mixedNote(c))) note += mixedNote(c);
    alias =
      (fn.includes("DISTINCT") ? "distinct" : fn.slice(0, -1).toLowerCase()) +
      "_" +
      c.name;
    detail = fn + name(c) + ") skips empty cells.";
  }
  if (!key && order) invalid();
  const selection = key ? key + " AS " + quoteColumn(dimension) + ", " : "";
  const group = key
    ? " GROUP BY " +
      groupBy +
      " ORDER BY " +
      (order ? "2 " + order + " NULLS LAST, " : "") +
      "1" +
      take
    : "";
  return result(
    "SELECT " +
      selection +
      expression +
      " AS " +
      quoteColumn(alias) +
      source +
      group,
    alias,
    detail +
      (key ? " Group by " + dimension + "." : "") +
      (order
        ? " Sort " + (order === "DESC" ? "highest" : "lowest") + " first."
        : "") +
      note,
  );
}
