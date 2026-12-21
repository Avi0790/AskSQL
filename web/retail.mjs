// The original v3 planner is frozen for reproducible comparisons. Never pass an
// unhandled higher-order condition to its nearest-pattern fallback.
import { createEngine } from "./planner.mjs";
import { loadGuided } from "./grounding.mjs";
import { compile, catalog } from "./compiler.mjs";
import { applyScope, orderStatus, scopeNote, splitScope } from "./scope.mjs";

function need(
  message = "I can’t apply all the conditions in this question. Try one measure, one grouping and one date range.",
) {
  throw new Error(message);
}
function thresholdFor(q) {
  if (/\b(?:at most|no more than|up to)\b/.test(q) || q.includes("<="))
    return "<=";
  if (
    /\b(?:at least|no fewer than|or more|or above)\b/.test(q) ||
    q.includes(">=")
  )
    return ">=";
  if (
    /\b(?:over|more than|above|greater than|exceed\w*)\b/.test(q) ||
    q.includes(">")
  )
    return ">";
  if (/\b(?:under|less than|below|fewer than)\b/.test(q) || q.includes("<"))
    return "<";
  if (/\bexactly\b/.test(q)) return "=";
  return null;
}
function sqlText(v) {
  return "'" + String(v).replaceAll("'", "''") + "'";
}
function orderWindow(s, date = "o.ordered_on") {
  const conditions = [];
  if (s.start)
    conditions.push(
      date + " >= " + sqlText(s.start),
      date + " < " + sqlText(s.end),
    );
  if (s.day) conditions.push(date + " = " + sqlText(s.day));
  return conditions;
}
function regionFilters(s) {
  const terms = [];
  if (s.state) terms.push("c.state = " + sqlText(s.state));
  if (s.city) terms.push("c.city = " + sqlText(s.city));
  return terms;
}
function saleFilters(s, status) {
  const filters = [
    ...(status ? ["o.status = " + sqlText(status)] : []),
    ...regionFilters(s),
    ...orderWindow(s),
  ];
  if (s.category) filters.push("p.category = " + sqlText(s.category));
  if (s.product) filters.push("p.name = " + sqlText(s.product));
  return filters.length ? " WHERE " + filters.join(" AND ") : "";
}
const retailLines =
  " FROM orders o JOIN customers c USING (customer_id) JOIN order_items i USING (order_id) JOIN products p USING (product_id)";
const periods = ["start", "end", "day"],
  locations = ["city", "state"],
  merchandise = ["category", "product"];
const basicSales = [...periods, ...locations, "status"];
const saleScope = [...basicSales, ...merchandise];
function additions(q, parsed, every) {
  const { slots: s, words } = parsed,
    terms = words.join(" ");
  const has = (r) => r.test(terms);
  const accepts = (slots, defined) => {
    const allowed = new Set(
      (
        "how many much need want see check find give retrieve display pull count number total overall during within all currently only ever across are " +
        defined
      ).split(" "),
    );
    const residue = words.filter(
      (w) => !placeholders.has(w) && !allowed.has(w),
    );
    if (Object.keys(s).some((k) => !slots.includes(k)) || residue.length)
      need(
        "I couldn’t apply " +
          (residue.length
            ? "“" + residue.join(" ") + "”"
            : "all requested filters") +
          " to this calculation. Please simplify it.",
      );
  };
  const result = (sql, label, details) => ({
    ...parsed,
    sql,
    label,
    details,
    route: "rules",
  });
  const count = /\b(how many|count|number of)\b/.test(q);
  const cmp = thresholdFor(q);
  const saleStatus = orderStatus(s, every),
    countStatus = orderStatus(s, every, { counting: true, q });
  const singleDate =
    /\b(?:a single|same|one) (?:calendar )?(?:day|date)\b/.test(q);
  if (
    /\b(new|first[- ]time)\s+(customers?|buyers?|shoppers?|clients?)\b|\bfirst (?:ever |completed )?(?:purchase|order)\b.*\b(?:in|during) 20\d\d/.test(
      q,
    ) &&
    has(/\bcustomers?\b/)
  ) {
    if (
      every ||
      (s.status && s.status !== "completed") ||
      /\b(?:again|subsequent|before|after|registered|joined|signup|sign[ -]?up)\b/.test(
        q,
      )
    )
      need(
        "The store has order dates but no account creation dates. Try “How many first-time buyers in 2024?”",
      );
    accepts(
      [...basicSales],
      "are new first time customer customers distinct bought made order orders placed purchase who",
    );
    if (!s.start && !s.day)
      need("Choose a period for the first completed purchase.");
    const filters = [...regionFilters(s), ...orderWindow(s, "a.first_date")];
    const sql =
      "SELECT " +
      (count
        ? "COUNT(*) AS new_customers"
        : "c.customer_id, c.name, a.first_date") +
      " FROM (SELECT customer_id, MIN(ordered_on) AS first_date FROM orders WHERE status = 'completed' GROUP BY customer_id) a JOIN customers c USING (customer_id) WHERE " +
      filters.join(" AND ") +
      (count ? "" : " ORDER BY a.first_date, c.customer_id") +
      ";";
    return result(
      sql,
      "first purchases",
      "New means the first completed purchase in the available history (2022–2025). Signup dates are unavailable.",
    );
  }
  if (
    has(
      /\b(?:new|again|returning|repeat|loyal|active|inactive|retention|joined|register|signups?)\b/,
    ) ||
    /\bsigned up\b/.test(q) ||
    (has(/\bregistered\b/) && (s.start || s.day))
  )
    need(
      "I can’t establish signup or repeat activity from that request. Try “How many new customers in 2024?” for first completed purchases.",
    );
  if (singleDate && has(/\bcustomers\b/) && s.n && cmp && has(/\borders\b/)) {
    accepts(
      [...basicSales, "n"],
      "customers distinct who had placed or over than least day date single same calendar one orders deduplicate",
    );
    const grouped =
      "SELECT o.customer_id, o.ordered_on FROM orders o JOIN customers c USING (customer_id)" +
      saleFilters(s, countStatus) +
      " GROUP BY o.customer_id, o.ordered_on HAVING COUNT(*) " +
      cmp +
      " " +
      s.n;
    return result(
      "SELECT " +
        (count
          ? "COUNT(DISTINCT customer_id) AS buyers"
          : "DISTINCT customer_id") +
        " FROM (" +
        grouped +
        ")" +
        (count ? "" : " ORDER BY customer_id") +
        ";",
      "same-day buyers",
      "The threshold applies to each day separately. Each buyer counts once.",
    );
  }
  if (
    singleDate ||
    (/\b(?:same|single|one|each|per) (?:order|basket|transaction)\b/.test(q) &&
      cmp)
  )
    need("I can’t apply that threshold separately to each day or order.");
  if (
    s.n &&
    cmp &&
    (has(/\bcustomers?\b/) || /^who\b/.test(q)) &&
    has(/\b(?:products?|units)\b/)
  ) {
    accepts(
      [...saleScope, "n"],
      "customer customers living who bought buying ordered sold purchases products product units distinct over than least under fewer exactly or most have each names name id",
    );
    const unique = /\b(?:distinct|different|unique)\b/.test(q);
    const amount = unique ? "COUNT(DISTINCT i.product_id)" : "SUM(i.quantity)";
    const sql =
      "SELECT c.customer_id, c.name, " +
      amount +
      " AS " +
      (unique ? "products" : "units") +
      retailLines +
      saleFilters(s, saleStatus) +
      " GROUP BY c.customer_id, c.name HAVING " +
      amount +
      " " +
      cmp +
      " " +
      s.n;
    return result(
      count
        ? "SELECT COUNT(*) AS customers FROM (" + sql + ");"
        : sql + " ORDER BY c.customer_id;",
      "buyer threshold",
      "Each customer must meet the threshold across the entire period. Items mean " +
        (unique ? "distinct products." : "units, including repeat purchases."),
    );
  }
  if (
    s.cost != null &&
    cmp &&
    has(/\borders?\b/) &&
    !has(/\b(?:customers?|products?|units)\b/)
  ) {
    accepts(
      [...basicSales, "cost"],
      "orders order totals value amount worth dollars price over than under fewer least most exactly or went had placed cost each id ids amounts above more",
    );
    const calc = "SUM(i.quantity * i.unit_price_cents)";
    const grouped =
      "SELECT o.order_id, o.ordered_on, o.status, " +
      calc +
      " / 100.0 AS total_usd FROM orders o JOIN customers c USING (customer_id) JOIN order_items i USING (order_id)" +
      saleFilters(s, countStatus) +
      " GROUP BY o.order_id, o.ordered_on, o.status HAVING " +
      calc +
      " " +
      cmp +
      " " +
      s.cost;
    return result(
      count
        ? "SELECT COUNT(*) AS orders FROM (" + grouped + ");"
        : grouped + " ORDER BY total_usd DESC, o.order_id;",
      "order totals",
      "Compares the entire order total in cents, after discounts.",
    );
  }
  if (
    /\b(?:cheapest|least expensive|lowest[- ]priced|most expensive|priciest)\b/.test(
      q,
    ) &&
    has(/\bproducts?\b/) &&
    !/\b(?:spread|between|both|range)\b/.test(q)
  ) {
    accepts(
      ["category", "n"],
      "lowest least expensive price priced highest product products top names name list catalog dollars category collection ties alphabetized",
    );
    const asc = /cheapest|least expensive|lowest/.test(q);
    if (asc && /most expensive|priciest/.test(q))
      need("Choose one end of the price range.");
    if (cmp) need();
    const sql =
      "SELECT name, price_cents / 100.0 AS price_usd FROM products" +
      (s.category ? " WHERE category = " + sqlText(s.category) : "") +
      " ORDER BY price_cents " +
      (asc ? "ASC" : "DESC") +
      ", name LIMIT " +
      (s.n || 1) +
      ";";
    return result(
      sql,
      "catalog prices",
      "Uses the current catalog price. Ties are resolved alphabetically.",
    );
  }
  const perCat =
    /\b(?:(?:each|every|per|by) (?:product )?(?:category|department)|in all categories)\b/.test(
      q,
    );
  const selling =
    /\b(?:best[- ]?sell(?:ing|ers?)?|top[- ]selling|sell[s]? (?:the )?most|sold (?:the )?(?:most|best)|most (?:units )?sold|most popular|highest selling)\b/.test(
      q,
    );
  if (
    has(/\bproducts?\b/) &&
    (selling || (perCat && /\b(top|highest|most|best|first)\b/.test(q))) &&
    !has(/\b(?:date|day|year|month|cities|city|state|customers)\b/)
  ) {
    accepts(
      [...basicSales, "category", "n"],
      "top highest selling sells sold sell lead product products first rank category categories each every per units revenue sales dollars name names popular most best",
    );
    if (
      count ||
      /\b(?:both|lowest|fewest|bottom|worst|least)\b/.test(q) ||
      (has(/\bunits\b/) && has(/\brevenue\b/))
    )
      need();
    const money =
      has(/\b(?:revenue|dollars)\b/) ||
      /\b(?:by|highest|most|in) (?:total )?sales\b/.test(q);
    if (cmp || (money && has(/\bunits\b/))) need();
    const expr = money
      ? "SUM(i.quantity * i.unit_price_cents) / 100.0"
      : "SUM(i.quantity)";
    const alias = money ? "revenue_usd" : "units";
    const window =
      "ROW_NUMBER() OVER (" +
      (perCat ? "PARTITION BY p.category " : "") +
      "ORDER BY " +
      expr +
      " DESC, p.name)";
    const sub =
      "SELECT p.category, p.name, " +
      expr +
      " AS " +
      alias +
      ", " +
      window +
      " AS place" +
      retailLines +
      saleFilters(s, saleStatus) +
      " GROUP BY p.category, p.product_id, p.name";
    const sql =
      "SELECT " +
      (perCat ? "category, " : "") +
      "name, " +
      alias +
      " FROM (" +
      sub +
      ") WHERE place <= " +
      (s.n || 1) +
      " ORDER BY " +
      (perCat ? "category, " : "") +
      "place;";
    return result(
      sql,
      "best sellers",
      "Best selling means " +
        (money ? "sales revenue" : "units sold") +
        (perCat ? " within each category" : "") +
        ". Ties use product name.",
    );
  }
  if (
    (perCat && selling) ||
    (/\b(?:each|per|every) (?:state|customer|city|month|year|category|department|region)\b/.test(
      q,
    ) &&
      selling)
  )
    need("Try “Best selling product in each category” or ask for one ranking.");
  if (
    s.status &&
    /\b(?:percentage|percent|share)\b/.test(q) &&
    has(/\borders\b/)
  ) {
    accepts(
      basicSales,
      "percentage percent share orders placed round rounded decimals",
    );
    const filter = [...regionFilters(s), ...orderWindow(s)];
    return result(
      "SELECT ROUND(100.0 * AVG(o.status = " +
        sqlText(s.status) +
        "), 2) AS " +
        s.status +
        "_percent FROM orders o JOIN customers c USING (customer_id)" +
        (filter.length ? " WHERE " + filter.join(" AND ") : "") +
        ";",
      "order percentage",
      "Percentage of matching orders across all statuses, rounded to two decimals.",
    );
  }
  if (
    !Object.keys(s).length &&
    has(/\bproducts\b/) &&
    has(/\bcatalog\b/) &&
    count
  ) {
    accepts([], "products catalog listed are");
    return result(
      catalog("count"),
      "catalog size",
      "Counts all products in the catalog, including unsold products.",
    );
  }
  if (
    s.day &&
    has(/\brevenue\b/) &&
    !has(/\b(?:by|group|products?|customers?|units|average|each)\b/)
  ) {
    accepts(saleScope, "revenue dollars orders sales generated");
    return result(
      compile(
        { group: "none", metric: "revenue", paid: Boolean(saleStatus) },
        s,
      ),
      "daily revenue",
      "Sales use the price paid on each line.",
    );
  }
  if (
    has(/\bproducts\b/) &&
    /\b(?:product count|distinct products|different products|variety of products)\b/.test(
      q,
    ) &&
    /\b(?:daily|each (?:state|day)|states? for|by state|per state|by date|per date|days? in)\b/.test(
      q,
    )
  ) {
    accepts(
      [...saleScope, "n"],
      "daily category product products day days date year had sold each per state highest lowest smallest distinct rank top variety orders once bought excluding without sales or want two",
    );
    const group = /\bstates?\b/.test(q) ? "state" : "date";
    const low = /\b(?:lowest|smallest|fewest)\b/.test(q);
    if (
      (/\b(excluding|without)\b/.test(q) &&
        !q.includes("excluding days without sales")) ||
      cmp ||
      (!s.n && /\b(?:top|rank|smallest|lowest|highest|most)\b/.test(q))
    )
      need();
    return result(
      compile(
        {
          metric: "products",
          group,
          sort: s.n ? (low ? "low" : "high") : "normal",
          limit: s.n,
          paid: Boolean(saleStatus),
        },
        s,
      ),
      "distinct products",
      "Each product counts once per " + group + " with matching orders.",
    );
  }
  if (
    has(/\byear\b/) &&
    has(/\borders\b/) &&
    /\b(?:by year|every year|per year)\b/.test(q) &&
    !has(/\b(?:sales|revenue|units|products|distinct)\b/)
  ) {
    accepts(
      basicSales,
      "year orders oldest first file every customers placed including statuses status",
    );
    return result(
      compile(
        { group: "year", metric: "orders", paid: Boolean(countStatus) },
        s,
      ),
      "annual orders",
      "Orders by year, oldest first.",
    );
  }
  if (
    has(/\bdate\b/) &&
    has(/\borders?\b/) &&
    s.n &&
    /\b(?:quietest|slowest|busiest)\b/.test(q)
  ) {
    accepts(
      [...basicSales, "n"],
      "date orders order quietest slowest busiest including statuses include each",
    );
    return result(
      compile(
        {
          group: "date",
          metric: "orders",
          limit: s.n,
          paid: Boolean(countStatus),
          sort: q.includes("busiest") ? "high" : "low",
        },
        s,
      ),
      "daily orders",
      "Ranks days with orders.",
    );
  }
  if (/\b(?:highest[- ]spending|top[- ]spending) customer\b/.test(q) && !s.n) {
    accepts(
      basicSales,
      "highest top spend spending customer annual name use alphabetical break ties order",
    );
    const base =
      "SELECT c.name, SUM(i.quantity * i.unit_price_cents) / 100.0 AS revenue_usd" +
      retailLines +
      saleFilters(s, saleStatus);
    return result(
      base +
        " GROUP BY c.customer_id, c.name ORDER BY revenue_usd DESC, c.name, c.customer_id LIMIT 1;",
      "top customer",
      "Ranks individual customers by amount spent. Ties use customer name.",
    );
  }
  // Count buyers, units, orders and revenue without inferring an unrelated ranking.
  if (!s.n && !s.oid && s.cost == null && s.low == null && !s.person) {
    const core = terms
      .replace(
        /\b(?:vx(?:category|state|city|status|product|period|day)|during|overall|across|placed|there|storewide|were)\b/g,
        " ",
      )
      .trim()
      .replace(/\s+/g, " ");
    const single = core.match(
      /^(?:(?:how many|how much|count|number|total|sum|all|store) )*(?:distinct )?(customers|orders|units|revenue|sales|sales dollars)(?: (?:sold|bought|made|ever))?$/,
    );
    if (
      single &&
      (s.start ||
        s.day ||
        s.state ||
        s.category ||
        s.product ||
        s.status ||
        /units|sales|revenue/.test(core))
    ) {
      if (/\b(?:which|list|names?|who)\b/.test(q) && !count) need();
      const metric = single[1].startsWith("sales") ? "revenue" : single[1];
      if (metric === "revenue" && /how many/.test(core))
        need("Do you mean order count or sales revenue?");
      if (
        metric === "customers" &&
        !s.start &&
        !s.day &&
        !s.status &&
        !s.product &&
        !s.category
      )
        return null;
      if (s.status && s.status !== "completed" && metric === "revenue")
        need(
          "Revenue includes completed orders. Ask for an order count by status.",
        );
      const paid = Boolean(metric === "orders" ? countStatus : saleStatus);
      return result(
        compile({ group: "none", metric, paid }, s),
        "total " + metric,
        {
          customers: "Counts different buyers with matching orders.",
          orders: "Counts matching orders.",
          units: "Adds up the quantity on every matching line.",
          revenue: "Adds up the price paid on every matching line.",
        }[metric],
      );
    }
  }
  return null;
}

// Conservative scope for the legacy parser. Unrecognized qualifiers, a second
// grouping, and unmatched quantities should lead to a clarification, not rows.
const retailVocabulary = new Set(
  (
    "above across active actually address all alphabetical alphabetically alphabetize " +
    "alphabetized altogether among amount amounts annual anyone anything appear appeared are " +
    "ascending average back bag be between biggest book both bottom bought break bring brought " +
    "budgeting busiest business buy calendar came cancellations catalog categories category " +
    "cent cents charged check choose chronological city code collection compared comparing " +
    "contained containing contains copies count counting counts current customer customers " +
    "daily date dates day days descending details difference directory discount distinct dollar " +
    "dollars don't down drink during each earlier earliest end ended ever every everything " +
    "exactly exceeded expensive far fewer fewest file find first fit generate generated give " +
    "greatest group had happened highest how i'd i'm id if include included including inclusive " +
    "item its just label largest last latest lead least led like line lines listed listing live " +
    "living location long lost lowest made make many mean metadata mm money month months more " +
    "much multiple name named names nearest need no not nothing number often oldest once one " +
    "only or order ordered orders out over overall overview paid pair paying people per picked " +
    "place placed plain points popular price priced product products provide pull purchases put " +
    "quarter rank receipt received recent recently record regardless registered residence " +
    "result revenue round rounded rows sale sales same save saw section see sell selling sells " +
    "single skip slowest smallest so sold sort sorted spend spenders spread start starting " +
    "state status statuses sticker still store storewide summary take taken than them then " +
    "there they those through tie tied ties time today together took top topped total totals " +
    "town twice under unit units up use using value variety want weight weighted went what when " +
    "where whether who whose winning within year years yyyy z zero zeroes "
  )
    .trim()
    .split(" "),
);
const placeholders = new Set(
  "vxday vxperiod vxoid vxcost vxlow vxhigh vxn vxcategory vxcity vxstate vxproduct vxperson vxstatus".split(
    " ",
  ),
);
function validateLegacy(q, p, parsed) {
  const { sql, plan } = p,
    s = parsed.slots;
  if (
    p.label === "average_order" &&
    /\b(?:most|highest|largest|biggest|top|max(?:imum)?)\b/.test(q)
  )
    need(
      "I can’t apply this ranking to an order average. Try “Largest order in 2025”.",
    );
  const months =
    "january february march april may june july august september october november december".split(
      " ",
    );
  const firstMonth = s.start ? months[Number(s.start.slice(5, 7)) - 1] : "";
  const ignoreStart = (w) =>
    w === firstMonth && /\bstart(?:ing)? with\b/.test(q);
  const words = parsed.words.filter(
    (x) => !ignoreStart(x) && !placeholders.has(x) && !retailVocabulary.has(x),
  );
  if (words.length)
    need(
      "I don’t know how to apply “" +
        [...new Set(words)].slice(0, 3).join(" ") +
        "”. Try rephrasing or removing that condition.",
    );
  // Only rewrite ordering when the selected fields and base query agree.
  if (
    p.label === "price_band" &&
    /\b(?:names only|names of|only names)\b/.test(q)
  ) {
    if (!/\b(?:a to z|alphabetic\w*|by name)\b/.test(q)) need();
    return {
      ...p,
      route: "rules",
      attention: null,
      label: "catalog names",
      details: "Catalog names in alphabetical order.",
      sql: sql
        .replace(
          /^SELECT name, .*? FROM products /,
          "SELECT name FROM products ",
        )
        .replace(/ORDER BY price_cents, name;/, "ORDER BY name;"),
    };
  }
  if (p.label === "receipt" && /\bproduct id order\b/.test(q))
    return {
      ...p,
      sql: sql.replace(/ORDER BY p.name;/, "ORDER BY p.product_id;"),
    };
  if (p.label === "customer orders" && /\bby order (number|id)\b/.test(q))
    return {
      ...p,
      sql: sql.replace(
        /ORDER BY o.ordered_on, o.order_id;/,
        "ORDER BY o.order_id;",
      ),
    };
  if (
    /\b(?:different|distinct|unique) (?:dates|days)\b/.test(q) &&
    !sql.includes("COUNT(DISTINCT o.ordered_on)")
  )
    need("I can’t count distinct purchase days per customer yet.");
  if (
    /^first_product\./.test(p.label) &&
    !/\b(?:product|item|best|first|top|number one)\b/.test(q)
  )
    need();
  if (/\b(?:discount|discounted)\b/.test(q) && !sql.includes("price_cents - "))
    need();
  if (
    /\b(?:first|last|highest|lowest|every|each|month|day|year|top|distinct|average|earliest)\b/.test(
      q.replace(/oldest first/g, ""),
    ) &&
    p.label === "customer_orders" &&
    /LIMIT 1/.test(sql) === false
  )
    need();
  const groupKeys = {
    month: "month",
    year: "year",
    category: "p.category",
    city: "c.city",
    state: "c.state",
    date: "o.ordered_on",
    day: "o.ordered_on",
    product: "p.product_id",
    customer: "c.customer_id",
    status: "o.status",
  };
  const groups = q.replace(
    /(?:order(?:ed)?|sort(?:ed)?|ties) by (?:customer|product) (?:name|id)/g,
    "",
  );
  for (const match of groups.matchAll(
    /\b(?:by|each|per|every) (?:calendar )?(month|year|category|city|state|date|day|product|customer|status)\b/g,
  )) {
    if (
      !sql.includes("GROUP BY " + groupKeys[match[1]]) &&
      !sql.includes("GROUP BY " + match[1] + " ")
    )
      need(
        "I can’t group this calculation by " +
          match[1] +
          ". Please choose one supported grouping.",
      );
  }
  if (/\b(?:sales|revenue) by\b/.test(q) && !sql.includes("price_cents"))
    need();
  if (
    /\bwhere\b/.test(q) &&
    /\b(?:over|above|under|at least|greater than|more than|less than)\b/.test(
      q,
    ) &&
    sql.includes("HAVING ")
  )
    need(
      "I can’t safely tell whether you mean individual rows or group totals.",
    );
  const op = thresholdFor(q);
  if (op && s.n != null && !sql.includes("HAVING ") && !/LIMIT /.test(sql))
    need();
  if (op && s.n != null && sql.includes("LIMIT ") && !sql.includes("HAVING "))
    need();
  if (
    ((op && s.n != null) || (op && s.cost != null)) &&
    !sql.includes(" " + op + " " + (s.cost ?? s.n))
  )
    need("The requested threshold was not applied. Try a single comparison.");
  if (
    s.n &&
    !sql.includes("LIMIT " + s.n) &&
    !sql.includes("HAVING ") &&
    !/\b(?:copies|quantity)\b/.test(q)
  )
    need("I can’t account for the requested number.");
  if (
    s.n &&
    /\b(?:top|bottom|rank|leading|best|highest|lowest)\b/.test(q) &&
    !op &&
    !sql.includes("LIMIT " + s.n)
  )
    need();
  if (
    /\b(?:registered|directory|on file)\b/.test(q) &&
    /\borders\b/.test(sql) &&
    !q.includes("year on file")
  )
    need();
  if (
    /\bevery (?:calendar )?(?:year|month)\b/.test(q) &&
    /\b(?:who|people|customers|shoppers)\b/.test(q) &&
    !q.startsWith("for every")
  )
    need();
  if (
    /\b(?:last|first|earliest|latest) (?:completed )?(?:purchase|order)\b/.test(
      q,
    ) &&
    !/(?:MIN|MAX)\(|LIMIT 1/.test(sql)
  )
    need();
  if (
    /\b(?:single|per) (?:item|basket|order)\b/.test(q) &&
    /\b(?:who|customers|people|buyers)\b/.test(q)
  )
    need();
  if (
    /\b(?:per|each|by) (?:state|city|month|day|year|category|product|customer)\b/.test(
      q,
    ) &&
    !sql.includes("GROUP BY") &&
    !/\b(?:order|sort|sorted|break ties) by\b/.test(q)
  )
    need();
  if (/\b(?:units|quantity|quantities)\b/.test(q) && !sql.includes("quantity"))
    need();
  if (
    /\b(?:total units|total number of units)\b/.test(q) &&
    /GROUP BY/.test(sql) &&
    !q.includes(" by ") &&
    !s.n
  )
    need();
  if (
    /\b(?:revenue|spend|sales dollars)\b/.test(q) &&
    !sql.includes("price_cents")
  )
    need();
  if (
    /\b(?:distinct|different|unique) (products|customers|orders)\b/.test(q) &&
    !/DISTINCT/.test(sql)
  )
    need();
  if (
    /\b(?:day|days|dates)\b/.test(parsed.words.join(" ")) &&
    !sql.includes("ordered_on")
  )
    need();
  if (
    /\b(?:daily|per day|each day|by date)\b/.test(q) &&
    !sql.includes("GROUP BY o.ordered_on")
  )
    need();
  if (
    /\b(?:monthly|per month|each month|by month)\b/.test(q) &&
    !sql.includes("GROUP BY month")
  )
    need();
  if (
    /\b(?:product count|different products|variety of products)\b/.test(q) &&
    plan?.metric === "orders"
  )
    need();
  if (
    /\b(?:repeat|repeated|more than one|at least one)\b/.test(q) &&
    !sql.includes("HAVING ")
  )
    need();
  if (
    s.state ||
    s.city ||
    s.status ||
    s.person ||
    s.product ||
    s.category ||
    s.start ||
    s.day
  ) {
    for (const key of [
      "state",
      "city",
      "status",
      "person",
      "product",
      "category",
      "start",
      "end",
      "day",
    ])
      if (
        s[key] != null &&
        !(s.oid && key === "status" && p.label === "order status") &&
        !sql.includes(sqlText(s[key]))
      )
        need(
          "This plan would drop the " +
            key +
            " filter. Please ask a simpler question.",
        );
  }
  if (s.oid && !sql.includes(String(s.oid))) need();
  if (
    /\b(?:units|quantity) and (?:distinct )?(?:customers|buyers|orders|sales|revenue)\b|\b(?:revenue|sales) and (?:units|customers|orders)\b/.test(
      q,
    )
  )
    need("Choose one measure at a time.");
  return p;
}

// A superlative needs a unit of comparison. Offer multiple fully scoped
// queries instead of letting the nearest template silently choose a total.
function retailSalesRanking(q, parsed, datePattern, every) {
  if (!/\b(?:most|highest|biggest|largest|top|maximum|max|best)\b/.test(q))
    return;
  let core = q
    .replace(/[?!.]+$/, "")
    .trim()
    .replace(
      /^(?:please )?(?:show (?:me )?|give me |what (?:was|is|were|are) |which was |what's )?(?:the )?/,
      "",
    );
  const date = core.match(datePattern);
  if (date) core = core.replace(date[0], "");
  const tail =
    (date ? " in " + date[1] : "") + (every ? " regardless of status" : "");
  const isOrder =
    /^(?:which|what) (?:order|transaction) (?:(?:was|is) (?:the )?(?:largest|biggest|most expensive)|(?:had|has|generated) (?:the )?(?:highest|largest|biggest|most) (?:order value|total|sales?|revenue))$/.test(
      core,
    ) ||
    /^(?:(?:largest|highest|biggest|maximum|max|most expensive|highest[- ]value|top) (?:single )?(?:order|transaction|purchase|sale)(?: (?:value|total|by (?:sales|revenue|value)))?|most (?:expensive )?single sale)$/.test(
      core,
    );
  const ranking = core.match(
    /^(?:most|highest|top|best|biggest|largest|max(?:imum)?) (?:total )?(?:sales?|revenue)(?: (?:by|per) (product|month|state|city|category|order|day|date|year))?$/,
  );
  const direct = core.match(
    /^top (product|month|state|city|category|order|day|date|year) by (revenue|sales|units sold)$/,
  );
  if (!isOrder && !ranking && !direct) {
    if (
      /^(?:(?:most|highest|top|best|biggest|largest|max(?:imum)?) (?:single )?(?:sales?|order|transaction)|most expensive order)\b/.test(
        core,
      ) &&
      !/^(?:highest|top) sales by customer$/.test(core)
    ) {
      need(
        "I can’t apply every condition to this ranking. Try “Largest order in 2025” or name one group such as “Top product by revenue in 2025”.",
      );
    }
    return;
  }
  const s = parsed.slots;
  if (
    Object.keys(s).some((k) => !periods.includes(k)) ||
    Boolean(date) !== Boolean(s.start || s.day)
  )
    need("Please specify one date range for the sales ranking.");
  if (!isOrder && ranking && !ranking[1]) {
    const options = [
      ["Largest order", "Largest order"],
      ["Top product by revenue", "Top product by revenue"],
      ["Best month by revenue", "Top month by revenue"],
      ["Most units sold", "Top product by units sold"],
      ["Top state by revenue", "Top state by revenue"],
      ["Total sales", "Total sales"],
    ];
    const err = Error("Which sales figure do you mean?");
    err.choices = options.map(([, question]) => question + tail);
    err.sales = {
      labels: options.map(([label]) => label),
      detail:
        (date ? date[1].replace(/^\w/, (ch) => ch.toUpperCase()) + " · " : "") +
        (every ? "Every order status" : "Completed orders only"),
    };
    throw err;
  }
  const key = isOrder ? "order" : ranking?.[1] || direct[1];
  const group = key === "day" ? "date" : key;
  const metric = direct?.[2] === "units sold" ? "units" : "revenue";
  // Keep product ties alphabetical, as in the store's best-seller report.
  const sql =
    group === "product"
      ? "SELECT p.name, " +
        (metric === "units"
          ? "SUM(i.quantity) AS units"
          : "SUM(i.quantity * i.unit_price_cents) / 100.0 AS revenue_usd") +
        retailLines +
        saleFilters(s, orderStatus(s, every)) +
        " GROUP BY p.product_id, p.name ORDER BY 2 DESC, p.name LIMIT 1;"
      : compile({ group, metric, sort: "high", limit: 1, paid: !every }, s);
  const details =
    group === "order"
      ? "Sum the line items in each order, then show the highest " +
        (metric === "units" ? "quantity" : "order total") +
        ". Ties use the lowest order ID."
      : "Rank each " +
        key +
        " by total " +
        (metric === "units" ? "units sold" : "sales revenue") +
        " and show the highest. Ties use the first group in ascending order.";
  return {
    ...parsed,
    sql,
    route: "rules",
    label: group + "." + metric,
    details,
  };
}

export function createRetail(spec, composer) {
  const datePattern = new RegExp(
    " (?:(?:in|for|during|of|on) )?(" + spec.regex.date + ")(?=$| by | per )",
  );
  const legacy = createEngine(spec, composer),
    parse = loadGuided(spec).parse;
  const answer = (question, every) => {
    const q = question
      .toLowerCase()
      .replaceAll("’", "'")
      .trim()
      .replace(/\s+/g, " ");
    if (
      !q ||
      question.length > 480 ||
      /\bvx(?:state|period|category|status|day|person|city|n|product|cost|oid|high|low)\b/.test(
        q,
      )
    )
      need();
    if (
      /\b(?:yesterday|tomorrow|last (?:year|week|month)|this (?:month|year|week)|weekends?|saturdays?|sundays?|weekdays?|before|after|since|except|but no|followed by|again|excluding|without|instead|outside|unless|other than|not in|never|haven't|hasn't|didn't|only if|plus|either|versus|vs|growth|change|compared (?:to|with)(?! (?:today's )?catalog prices)|compare|comparing (?![^.]*\bthrough\b)|twice as|per capita)\b/.test(
        q,
      ) &&
      !/excluding days without sales/.test(q)
    )
      need(
        "That comparison or exclusion needs a separate calculation. I won’t drop the condition.",
      );
    if (
      /\b(?:between|from)\s+\d{4}\s+(?:and|through|to)\s+\d{4}/.test(q) ===
        false &&
      (q.match(/\b20\d\d\b/g) || []).length > 1 &&
      !/\b(?:through|to|between|across)\b/.test(q)
    )
      need(
        "Use one date range. I can’t compare multiple periods in one question.",
      );
    if (
      /\b(?:not including|but not|and not|isn.t|aren.t|no longer|minus|other than|instead of|more than once|excluding|only on)\b/.test(
        q,
      ) &&
      !q.includes("excluding days without sales")
    )
      need("I can’t safely apply this exclusion or extra condition.");
    if (/\b(?:signup|sign-up|registration|joined)\b/.test(q))
      need("The store has no signup date. You can ask about first purchases.");
    if (
      /\b(?:where|who|that)\b.*\b(?:more|over|fewer|less|least|under)\b.*\b(?:products?|items?|units)\b/.test(
        q,
      ) &&
      /\b(?:per|each|single|every) (?:order|month|year|basket|day)\b/.test(q)
    )
      need();
    const normalized = question
      .replace(/\bhome address\b/gi, "residence")
      .replace(
        /(?:round(?:ed|ing)? )?(?:to )?(?:two|2) decimal(?: places?| points?|s)\b/gi,
        "rounded",
      )
      .replace(
        /\b(first|last) day of (202[2-5])\b/gi,
        (_, part, y) =>
          y + (part.toLowerCase() === "first" ? "-01-01" : "-12-31"),
      )
      .replace(
        /\b(?:cancellations|cancellations count)\b/gi,
        "cancelled orders",
      )
      .replace(/\b(through|and|to) ([a-z]+) of (202[2-5])\b/gi, "$1 $2 $3")
      .replace(
        /\b(?:more than|over|fewer than|less than|at least|exactly) one\b(?! line)/gi,
        (s) => s.replace(/one$/i, "1"),
      );
    // In a ranking, a bare year follows the operation. Leave order-number lookups alone.
    const parsed = parse(
      normalized.replace(
        /\b(largest|highest|biggest|top) order (202[2-5])(?=[.!?]*$)/i,
        "$1 order in $2",
      ),
    );
    if (
      parsed.words.filter((w) => w === "vxn").length > 1 ||
      /\b(?:and|or)\b.*\b(?:but not|excluding|without)\b/.test(q)
    )
      need();
    if (
      /\b(?:or)\b/.test(q.replace(/\bor (?:more|above|zero)\b/g, "")) &&
      !q.includes("or not")
    )
      need();
    if (every && parsed.slots.status) need();
    if (
      /\b(?:year|month|day|city|state|product|category) and (?:year|month|day|city|state|product|category)\b/.test(
        q,
      ) &&
      !parsed.slots.oid
    )
      need("Choose a single grouping.");
    if (
      /\b(?:top|bottom|best|highest|lowest)\b.*\b(?:products?|customers?|items?|orders?) (?:in each|per|for each|in every)\b/.test(
        q,
      ) &&
      !/(?:each|per|every) (?:category|department)\b/.test(q)
    )
      need(
        "I can’t rank separate groups for that request. Try one overall ranking.",
      );
    if (
      /\b(?:at least|above|under|more than|less than|exactly|greater than|over|at most|fewer than)\b/.test(
        q,
      ) &&
      parsed.slots.cost == null &&
      !parsed.slots.n &&
      !/\bover (?:the )?(?:first|last|second|20\d\d)\b/.test(q)
    )
      need("Use a numeric threshold and give its unit.");
    if (
      /\b(?:except|including|excluding|only|over|under|from|in|where|more than|less than|at least|without|before|after|and|by)\s*[.?!]*$/i.test(
        q,
      ) &&
      !(
        /(category|live)\b.*\bin[?.!]*$/.test(q) &&
        (parsed.slots.product || parsed.slots.oid)
      ) &&
      !(parsed.slots.state === "IN" && /\bIN[?.!]*$/.test(question.trim()))
    )
      need();
    const ranking = retailSalesRanking(q, parsed, datePattern, every);
    if (ranking) return ranking;
    const extra = additions(q, parsed, every);
    if (extra) return extra;
    if (
      /\b(?:sells|selling|daily average|by week|per week|per customer per|per category per|whose|exactly one of|items per|single day|per visit)\b/.test(
        q,
      )
    )
      need();
    if (/[<>]=?/.test(q))
      need("Please spell out your comparison, for example “orders over $500”.");
    if (
      parsed.slots.n &&
      thresholdFor(q) &&
      /\b(?:products?|items?|units)\b/.test(q) &&
      /\b(?:buyers|customers|shoppers|people)\b/.test(q)
    )
      need();
    const planned = legacy.predict(normalized);
    return validateLegacy(
      q,
      applyScope(planned, parsed.slots, every, q),
      parsed,
    );
  };
  return (question) => {
    const { every, rest } = splitScope(question);
    const out = answer(rest, every);
    return { ...out, scope: scopeNote(out.sql) };
  };
}
