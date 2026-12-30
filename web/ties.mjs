// A ranking stops at the number of rows requested, even when the next row has
// the same value. Read on from the last row shown and report what ties with it.
// The issued SQL stays as it is, so saved comparisons keep their meaning.
const tieCap = 100;
const rankedList =
  /^SELECT [^]* ORDER BY ("(?:[^"]|"")+"|[\w.]+) (?:ASC|DESC)(?: NULLS LAST)?(?:, [\w.]+(?: ASC| DESC)?)* LIMIT (\d+);$/;
const rankedPlace = / WHERE place <= (\d+) ORDER BY (category, )?place;$/;

// Sums of decimals carry noise far below any value a reader would see.
const tieValue = (v) =>
  typeof v === "number" ? Number(v.toPrecision(12)) : null;

export function findTies(sql, read) {
  const list = sql.match(rankedList),
    place = !list && sql.match(rankedPlace);
  if (!list && !place) return null;
  const n = Number(list ? list[2] : place[1]);
  const grouped = Boolean(place?.[2]);
  // Each group starts with the last row that the reader can see.
  const { cols, rows } = read(
    list
      ? sql.replace(/ LIMIT \d+;$/, ` LIMIT ${tieCap + 1} OFFSET ${n - 1};`)
      : sql.replace(
          ` WHERE place <= ${n} ORDER BY`,
          ` WHERE place >= ${n} ORDER BY`,
        ),
  );
  let key = cols.length - 1;
  if (list && /^\d+$/.test(list[1])) key = Number(list[1]) - 1;
  else if (list) {
    const name = list[1].replace(/^"|"$/g, "").replaceAll('""', '"');
    key = cols.indexOf(name === "price_cents" ? "price_usd" : name);
  }
  if (key < 0) return null;
  const last = new Map(),
    ties = [];
  for (const row of rows) {
    const group = grouped ? row[0] : "",
      value = tieValue(row[key]);
    if (!last.has(group)) last.set(group, value);
    else if (value !== null && value === last.get(group)) ties.push(row);
  }
  if (!ties.length) return null;
  return {
    cols,
    key,
    grouped,
    whole: sql.startsWith("SELECT * "),
    rows: ties,
    more: Boolean(list) && ties.length >= tieCap,
  };
}

function tieMeasure(name) {
  const m = name.match(/^(sum|avg|min|max|count|distinct)_(.+)$/);
  const words = {
    sum: "sum of ",
    avg: "average ",
    min: "minimum ",
    max: "maximum ",
    count: "count of ",
    distinct: "distinct count of ",
  };
  return m
    ? words[m[1]] + m[2]
    : name.replace(/_usd$/, "").replaceAll("_", " ");
}

export function tieMessage(found, show = (v) => String(v)) {
  if (!found) return "";
  const { cols, key, rows, grouped, whole, more } = found;
  const same = tieMeasure(cols[key]);
  const label = (row) => {
    const names = row.filter((v, i) => i !== key && typeof v === "string");
    if (names.length) return String(names.at(-1));
    const i = key === 0 ? 1 : 0;
    return (cols[i] === "order_id" ? "Order #" : "") + (row[i] ?? "Blank");
  };
  if (grouped)
    return (
      "Tied for the last place shown: " +
      rows
        .slice(0, 5)
        .map((r) => `${label(r)} in ${r[0]} (${show(r[key], cols[key])})`)
        .join(", ") +
      (rows.length > 5 ? ` and ${rows.length - 5} more` : "") +
      "."
    );
  const start = "Tied at " + show(rows[0][key], cols[key]) + ": ";
  const one = rows.length === 1;
  if (whole)
    return (
      start +
      (more ? "at least " : "") +
      `${rows.length} more ${one ? "row has" : "rows have"} the same ${same}.`
    );
  if (more)
    return start + `at least ${rows.length} others have the same ${same}.`;
  const names = rows.slice(0, 5).map(label);
  const rest = rows.length - names.length;
  if (rest) names.push(rest + " more");
  const text = one
    ? names[0]
    : names.slice(0, -1).join(", ") + " and " + names.at(-1);
  return start + text + ` ${one ? "has" : "have"} the same ${same}.`;
}
