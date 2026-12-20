// A finite set of identifiers and functions. Only the typed parser supplies values.
const dimensions = {
  none: [],
  order: ["o.order_id", "o.order_id", "o.order_id"],
  month: ["strftime('%Y-%m', o.ordered_on) AS month", "month", "month"],
  year: ["substr(o.ordered_on, 1, 4) AS year", "year", "year"],
  date: ["o.ordered_on", "o.ordered_on", "o.ordered_on"],
  city: ["c.city", "c.city", "c.city"],
  state: ["c.state", "c.state", "c.state"],
  status: ["o.status", "o.status", "o.status"],
  category: ["p.category", "p.category", "p.category"],
  product: ["p.name", "p.product_id, p.name", "p.name", "p.product_id"],
  customer: ["c.customer_id, c.name", "c.customer_id, c.name", "c.customer_id"],
};
const measures = {
  categories: ["COUNT(DISTINCT p.category)", "categories"],
  first: ["MIN(o.ordered_on)", "first_date"],
  last: ["MAX(o.ordered_on)", "last_date"],
  unitvalue: [
    "ROUND(SUM(i.unit_price_cents*i.quantity)*1.0/SUM(i.quantity)/100,2)",
    "unit_price_usd",
  ],
  lineunits: ["MAX(i.quantity)", "largest_line"],
  revenue: ["SUM(i.quantity * i.unit_price_cents) / 100.0", "revenue_usd"],
  units: ["SUM(i.quantity)", "units"],
  orders: ["COUNT(DISTINCT o.order_id)", "orders"],
  products: ["COUNT(DISTINCT i.product_id)", "products"],
  customers: ["COUNT(DISTINCT o.customer_id)", "customers"],
};
const columns = {
  state: "c.state",
  city: "c.city",
  category: "p.category",
  product: "p.name",
  person: "c.name",
  status: "o.status",
  day: "o.ordered_on",
  oid: "o.order_id",
  start: "o.ordered_on",
  end: "o.ordered_on",
};
const comparisons = {
  atleast: ">=",
  over: ">",
  equal: "=",
  under: "<",
  atmost: "<=",
};
const fields = {
  buyer: "c.name",
  date: "o.ordered_on",
  status: "o.status",
  city: "c.city",
  state: "c.state",
  id: "o.order_id",
  customer_id: "c.customer_id",
};
const check = (condition, message) => {
  if (!condition) throw Error(message);
};
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const bounded = (n, cap) => Number.isSafeInteger(n) && n > 0 && n <= cap;
function quote(v) {
  if (typeof v === "number") {
    check(Number.isSafeInteger(v), "Expected an integer.");
    return String(v);
  }
  check(
    typeof v === "string" && v.length <= 120 && !v.includes("\0"),
    "Invalid store value.",
  );
  return "'" + v.replaceAll("'", "''") + "'";
}
export function projection(names, oid) {
  check(
    names.length > 0 &&
      names.every((k) => has(fields, k)) &&
      bounded(oid, 20000),
    "Specify valid fields and an order number.",
  );
  const cols = names.map((k) => fields[k]).join(", ");
  const join = cols.includes("c.")
    ? " JOIN customers c USING (customer_id)"
    : "";
  return (
    "SELECT " +
    cols +
    " FROM orders o" +
    join +
    " WHERE o.order_id = " +
    oid +
    ";"
  );
}
export function compile(plan, slots) {
  const {
    outer,
    group,
    metric,
    sort = "normal",
    limit,
    comparison,
    cutoff,
    paid = true,
    countGroups = false,
  } = plan;
  check(
    has(dimensions, group) && has(measures, metric),
    "Choose a supported measure and grouping.",
  );
  check(["normal", "high", "low"].includes(sort), "Unknown sort direction.");
  check(
    limit == null || bounded(limit, 100),
    "Use a result limit between 1 and 100.",
  );
  check(
    !comparison ||
      (has(comparisons, comparison) &&
        Number.isFinite(cutoff) &&
        cutoff >= 0 &&
        cutoff <= 1e10),
    "Invalid threshold.",
  );
  check(
    group !== "none" || (!limit && !comparison && !countGroups),
    "Grouping required for this operation.",
  );
  const [dimension, key, defaultSort, tie] = dimensions[group];
  const [expression, alias] = measures[metric];
  const internalName = outer && metric === "revenue" ? "order_cents" : alias;
  const aggregate =
    outer && metric === "revenue"
      ? "SUM(i.quantity * i.unit_price_cents)"
      : group === "none" && ["revenue", "units"].includes(metric)
        ? "COALESCE(" + expression + ", 0)"
        : expression;
  const projection =
    plan.keysOnly && dimension
      ? dimension
      : (dimension ? dimension + ", " : "") + aggregate + " AS " + internalName;
  const where = [];
  const filters = { ...slots };
  // The caller must account for all numbers. No filter may silently disappear.
  if (limit != null || comparison) delete filters.n;
  if (comparison && metric === "revenue") delete filters.cost;
  if (paid && group !== "status" && filters.status == null)
    filters.status = "completed";
  for (const [k, v] of Object.entries(filters)) {
    check(
      has(columns, k),
      "This combination uses an unsupported filter. Try one measure at a time.",
    );
    const op = k === "start" ? ">=" : k === "end" ? "<" : "=";
    where.push(columns[k] + " " + op + " " + quote(v));
  }
  const nodes = expression + " " + projection + " " + where.join(" ");
  let sql = "SELECT " + projection + " FROM orders o";
  if (nodes.includes("c.")) sql += " JOIN customers c USING (customer_id)";
  if (nodes.includes("i.") || nodes.includes("p."))
    sql += " JOIN order_items i USING (order_id)";
  if (nodes.includes("p.")) sql += " JOIN products p USING (product_id)";
  if (where.length) sql += " WHERE " + where.join(" AND ");
  if (key) {
    sql += " GROUP BY " + key;
    if (comparison) {
      // Monetary thresholds and line prices are exact integer cents.
      const target =
        metric === "revenue"
          ? "SUM(i.quantity * i.unit_price_cents)"
          : expression;
      sql +=
        " HAVING " +
        target +
        " " +
        comparisons[comparison] +
        " " +
        quote(cutoff);
    }
    if (outer) {
      check(["MAX", "MIN", "AVG"].includes(outer), "Unknown outer measure.");
      return (
        "SELECT ROUND(" +
        outer +
        "(" +
        internalName +
        (metric === "revenue" ? ") / 100.0, 2) AS " : "), 2) AS ") +
        outer.toLowerCase() +
        "_" +
        alias +
        " FROM (" +
        sql +
        ");"
      );
    }
    if (countGroups)
      return "SELECT COUNT(*) AS groups_matched FROM (" + sql + ");";
    sql +=
      " ORDER BY " +
      (sort === "normal"
        ? defaultSort
        : alias +
          (sort === "high" ? " DESC, " : " ASC, ") +
          (tie || defaultSort));
    if (limit != null) sql += " LIMIT " + limit;
  }
  return sql + ";";
}

export function catalog(field, category, product) {
  const cols = {
    department: "category",
    spread: "(MAX(price_cents) - MIN(price_cents)) / 100.0 AS spread_usd",
    mean: "ROUND(AVG(price_cents) / 100.0, 2) AS average_usd",
    sum: "SUM(price_cents) / 100.0 AS total_usd",
    count: "COUNT(*) AS products",
  };
  check(has(cols, field), "Unsupported catalog field.");
  const constraint = product
    ? " WHERE name = " + quote(product)
    : category
      ? " WHERE category = " + quote(category)
      : "";
  return "SELECT " + cols[field] + " FROM products" + constraint + ";";
}
export function directory(level, slots) {
  check(["city", "state"].includes(level), "Unsupported location.");
  const conditions = slots.state ? " WHERE state = " + quote(slots.state) : "";
  return (
    "SELECT " +
    level +
    ", COUNT(*) AS customers FROM customers" +
    conditions +
    " GROUP BY " +
    level +
    " ORDER BY " +
    level +
    ";"
  );
}
