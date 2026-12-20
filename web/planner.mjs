// Hybrid inference. The learned axes are combined with schema and type checks.
// No gold queries, previous predictions, question IDs or evaluation sets enter this module.
import { loadNetwork } from "./network.mjs";
import { loadGuided } from "./grounding.mjs";
import { projection, compile, catalog, directory } from "./compiler.mjs";

const reject = (msg) => {
  throw new Error(msg);
};
const maxLabel = (dist, labels) => labels[dist.indexOf(Math.max(...dist))];
const patterns = {
  month: /\bmonths?\b/,
  year: /\b(?:year|years|yearly|annual|annually)\b/,
  date: /\b(?:date|day|days|daily)\b/,
  state: /\bstate\b/,
  city: /\bcit(?:y|ies)\b/,
  status: /\bstatus(?:es)?\b/,
  category: /\bcategor(?:y|ies)\b/,
  product: /\bproducts?\b/,
  customer: /\bcustomers?\b/,
};
const metricCues = {
  revenue:
    /\b(?:revenue|dollars?|money|turnover|earnings|income|spend|sales amount|sales value|gross|made|brought|takings)\b/,
  units: /\b(?:units|quantity|pieces)\b/,
  orders: /\b(?:orders?|transactions?|receipts?)\b/,
  customers: /\b(?:customers?|shoppers|people|buyers)\b/,
  products: /\b(?:products?|items?)\b/,
};
function fieldsForOrder(q, s) {
  if (
    !s.oid ||
    Object.keys(s).length !== 1 ||
    /\b(products?|items?|units?|quantit\w+|discount|price|savings|total|amount|dollars?|charged|cost)\b/.test(
      q,
    )
  )
    return null;
  const fields = [];
  const add = (condition, key) => {
    if (condition) fields.push(key);
  };
  const id = /\b(?:customer|buyer|shopper) (?:id|number)\b/.test(q);
  add(id, "customer_id");
  add(
    /\b(?:name|who|whose|customer name|ordered by|buyer name|shopper name|purchaser)\b/.test(
      q,
    ) ||
      (!id &&
        /\b(?:buyer|customer|shopper)\b/.test(q) &&
        !/\b(where|city|state|live)\b/.test(q)),
    "buyer",
  );
  add(/\b(?:date|when|day|time|dated)\b|placed on\b/.test(q), "date");
  add(/\b(?:status|stage|standing|condition)\b/.test(q), "status");
  add(/\b(?:city|town|where|location)\b/.test(q), "city");
  add(/\b(?:state|where|location)\b/.test(q), "state");
  if (fields.includes("city") && fields.includes("buyer") && !/name/.test(q))
    fields.splice(fields.indexOf("buyer"), 1);
  if (
    !fields.length &&
    /\b(details|record|summary|metadata|overview)\b/.test(q)
  )
    return ["buyer", "date", "status"];
  if (
    fields.length === 2 &&
    fields[0] === "buyer" &&
    fields[1] === "date" &&
    /\b(?:date|when)\b.*\b(?:buyer|customer|shopper|name|who)\b/.test(q)
  )
    fields.reverse();
  return fields.length ? fields : null;
}
function aggregateSpec(text, terms, s, axes) {
  const has = (k) => patterns[k].test(terms);
  const rank =
    /\b(top|rank|first vxn|highest|greatest|biggest|largest|leaders?|lead|fewest|lowest|smallest|quietest|slowest|bottom|peak|busiest|least|worst|best)\b/.test(
      terms,
    );
  const explicit =
    /\b(month|months|annual|annually|yearly|daily|break down|group|each|every|per|across|separate|by)\b/.test(
      terms,
    ) ||
    /\bby (?:calendar |order |product |customer )?(?:state|city|town|customer|buyer|shopper|product|month|year|day|date|category|status|department|item)s?\b/.test(
      text,
    );
  const countCustomers =
    /\bhow many (?:distinct )?(?:customers|people|buyers)\b/.test(terms);
  const threshold =
    /(?:\bat least\b|\bor (?:more|above|higher|greater)\b|\bno (?:fewer|less) than\b|\bminimum(?: of)?\b|\d\+|\bmore than\b|\bover\b|\bexactly\b|\bat most\b|\bexceed\w*\b|\bfewer than\b)/.test(
      text,
    );
  const comp = /\b(?:at most|no more than)\b/.test(text)
    ? "atmost"
    : /\bexactly\b/.test(text)
      ? "equal"
      : /\b(?:over|more than|exceed\w*)\b/.test(text)
        ? "over"
        : /\bfewer than\b/.test(text) && !text.includes("no fewer")
          ? "under"
          : "atleast";
  const buyerCondition =
    s.n &&
    metricCues.orders.test(terms) &&
    !s.oid &&
    !s.cost &&
    threshold &&
    /\b(?:customers?|who|people|buyers|shoppers)\b/.test(terms);
  if (buyerCondition)
    return {
      group: "customer",
      metric: "orders",
      sort: "normal",
      comparison: comp,
      cutoff: s.n,
      countGroups: countCustomers,
      paid: true,
    };
  if (
    s.cost &&
    threshold &&
    has("customer") &&
    /\b(?:spend|revenue)\b/.test(terms)
  )
    return {
      group: "customer",
      metric: "revenue",
      comparison: comp,
      cutoff: s.cost,
      countGroups: countCustomers,
    };
  if (s.cost && threshold && has("date") && /\b(?:sales|revenue)\b/.test(terms))
    return {
      group: "date",
      metric: "revenue",
      comparison: comp,
      cutoff: s.cost,
      countGroups: /how many|number|count/.test(terms),
    };
  if (s.cost != null || s.high != null || s.oid != null) return null;
  if (
    s.category &&
    s.state &&
    !rank &&
    /\bby (?:shoppers|customers|people|buyers) (?:in|from|who)\b/.test(text) &&
    !/\b(?:each|per)\b/.test(terms)
  )
    return null;
  if (s.person && !explicit && !rank) return null;
  if (
    /\b(?:average|median|price|discount|expensive|cheaper|list price|never|first sale|recent|ever sold|last sold|fewest dollars paid)\b/.test(
      terms,
    )
  )
    return null;
  if (
    /\b(?:share|ratio|percentage|percent|difference|growth|compared|versus|vs|change)\b/.test(
      terms,
    )
  )
    return null;
  if (
    s.product &&
    !has("date") &&
    !has("month") &&
    !has("year") &&
    !has("state") &&
    !has("city") &&
    !has("category") &&
    !has("status") &&
    !rank
  )
    return null;
  if (
    s.category &&
    !s.start &&
    !s.day &&
    !s.state &&
    !s.status &&
    !/\b(?:sales|revenue|sold|orders|units|spend|customers)\b/.test(terms)
  )
    return null;
  if (has("status") && s.status) return null;
  if (s.n && !rank && !threshold && !has("date")) return null;
  if (
    !rank &&
    !explicit &&
    !has("month") &&
    !has("date") &&
    !has("year") &&
    !has("status")
  )
    return null;
  if (/\b(?:when|first|last)\b/.test(terms) && !rank && !has("month"))
    return null;
  // Candidate dimensions must occur as words. Placeholders (e.g. vxstate)
  // refer to specific values and do not automatically trigger GROUP BY.
  const hints = Object.keys(patterns).filter(has);
  if (!hints.length) return null;
  const [modelMetric, modelGroup, modelSort] = axes;
  const specific = hints.filter((k) =>
    ["date", "month", "year", "state", "city", "status", "category"].includes(
      k,
    ),
  );
  let group = hints.includes(modelGroup)
    ? modelGroup
    : (specific[0] ?? hints[0]);
  if (specific.length === 1) group = specific[0];
  if (/\b(?:state|city) code\b/.test(terms) && s.product && has("state"))
    group = "state";
  if (
    has("product") &&
    /\brank\b|\btop\b|\blead\b/.test(terms) &&
    !specific.length
  )
    group = "product";
  if (
    has("status") &&
    /\b(?:across|regardless|any|all|without regard)\b/.test(terms) &&
    !/\b(?:per|by|each)\s+(?:order )?status\b/.test(text)
  )
    return null;
  if (!rank && !explicit && group === "date") return null;
  if (
    group === "customer" &&
    !rank &&
    !/\b(?:by|per|each|every|for each|grouped by) (?:individual )?(?:buyer|customer|shopper)/.test(
      text,
    )
  )
    return null;
  if (
    group === "product" &&
    !rank &&
    !/\b(?:by|per|each|every|for each) (?:individual )?(?:item|product)/.test(
      text,
    )
  )
    return null;
  // Explicit count or currency markers take precedence over an incompatible prediction.
  const choices = Object.entries(metricCues)
    .filter(([key, re]) => re.test(terms) && group + "s" !== key)
    .map(([key]) => key);
  let metric = modelMetric;
  if (choices.length === 1) metric = choices[0];
  else if (choices.includes("revenue")) metric = "revenue";
  else if (choices.includes("units")) metric = "units";
  else if (
    choices.includes("customers") &&
    group !== "customer" &&
    !/by (?:distinct )?orders\b/.test(text)
  )
    metric = "customers";
  else if (!choices.includes(modelMetric) && choices.length)
    metric = choices[0];
  if (!choices.length) {
    if (/\b(?:sales|sold|gross|generated|earned|income)\b/.test(terms))
      metric = "revenue";
    else if (group === "status") metric = "orders";
    else return null;
  }
  if (
    group === "category" &&
    /\b(?:products?|items?) categor/.test(text) &&
    /\borders\b/.test(terms)
  )
    metric = "orders";
  if (s.n && threshold && !rank && metric !== "revenue")
    return { group, metric, comparison: comp, cutoff: s.n };
  const orderCue =
    /\b(?:descending|highest first|high to low|largest first|most first)\b/.test(
      text,
    );
  const lowCue =
    /\b(?:least|bottom|fewest|smallest|lowest|worst|quietest|slowest)\b/.test(
      text,
    );
  const highCue =
    /\b(?:top|most|best|highest|largest|greatest|leading|biggest|first \d+|busiest)\b/.test(
      text,
    );
  const ranked = rank || orderCue;
  const sort = lowCue
    ? "low"
    : highCue || orderCue
      ? "high"
      : ranked
        ? modelSort === "normal"
          ? "high"
          : modelSort
        : "normal";
  const single =
    ranked &&
    !s.n &&
    !orderCue &&
    !/\b(?:rank all|from highest|from lowest|sorted|in order of|descending|highest to lowest)\b/.test(
      text,
    );
  const limit = s.n ?? (single ? 1 : null);
  if (!ranked && s.n) return null;
  const paid =
    !(
      metric === "orders" &&
      !s.status &&
      !s.product &&
      !s.category &&
      !["category", "product"].includes(group) &&
      !/\b(?:bought|sold|sales|purchases)\b/.test(text)
    ) && !/\b(?:all statuses|any status|regardless of status)\b/.test(text);
  return { group, metric, sort, limit, paid };
}
export function createEngine(spec, composer) {
  const guided = loadGuided(spec),
    classifier = loadNetwork(composer);
  function predict(question) {
    const text = question
      .trim()
      .toLowerCase()
      .replaceAll("’", "'")
      .replace(/\s+/g, " ");
    if (
      /\b(?:median|forecast|profit|percentage|percent|ratio|share|variance|growth|difference between|versus|vs|weather|population|salary)\b/.test(
        text,
      )
    )
      reject("That calculation is outside the store’s supported measures.");
    if (
      /\b(?:write|create|replace|grant|revoke|sql|truncate|exec|select)\s+(?:table|database|from|into|select|\*)\b/.test(
        text,
      )
    )
      reject("Ask a question in English about the store.");
    if (
      /\b(?:and|to|through)\b/.test(text) &&
      /\b(?:compare|separately|in both)\b/.test(text) &&
      text.match(/\b20\d{2}\b/g)?.length > 1
    )
      reject("Request one continuous period at a time.");
    if (
      /\b(?:but (?:none|not)|without any|excluding|except for|at the same time|neither)\b/.test(
        text,
      )
    )
      reject("This request needs an unsupported exclusion or comparison.");
    if (
      /\b(?:not in|neither|none in|and none|didn't|but no|across both|no pending|no cancelled|same day|more than one)\b/.test(
        text,
      )
    )
      reject("This comparison requires a separate query for each condition.");
    const input = question
      .replace(
        /\b(?:round(?:ed|ing)? )?(?:to )?(?:two|2) decimal (?:places|points)\b/gi,
        "rounded",
      )
      .replace(
        /\b(?:round(?:ed|ing)? )?(?:to )?(?:two|2) decimals\b/gi,
        "rounded",
      )
      .replace(
        /\b(?:first|last) day of (202[2-5])\b/gi,
        (part, y) =>
          y + (part.toLowerCase().startsWith("first") ? "-01-01" : "-12-31"),
      )
      .replace(/\bexactly one\b/gi, "exactly 1")
      .replace(/\b(through|and|to) ([a-z]+) of (202[2-5])\b/gi, "$1 $2 $3")
      .replace(
        /\b(?:cancellations|cancellations count)\b/gi,
        "cancelled orders",
      )
      .replace(/\bhome address\b/gi, "residence")
      .replace(/\border volume\b/gi, "order count");
    const parsed = guided.parse(input),
      { words, slots: s } = parsed;
    const terms = words.join(" ");
    if (
      !Object.keys(s).length &&
      /^(?:how many |count |number |total )?(?:customers|products|orders)(?: storewide| total| overall)?$/.test(
        terms,
      )
    ) {
      if (terms.includes("customers"))
        return {
          ...parsed,
          sql: "SELECT COUNT(*) AS customers FROM customers;",
          label: "registered customers",
          route: "fields",
        };
      if (terms.includes("products"))
        return {
          ...parsed,
          sql: "SELECT COUNT(*) AS products FROM products;",
          label: "catalog size",
          route: "fields",
        };
      return {
        ...parsed,
        sql: "SELECT COUNT(*) AS orders FROM orders;",
        label: "order count",
        route: "fields",
      };
    }
    if (
      !Object.keys(s).length &&
      !/\b(?:product|products|orders|order|customers|customer|revenue|units|sales|sold|dollars)\b/.test(
        terms,
      )
    )
      reject("Try asking about products, orders, customers or sales.");
    const fieldResult = (sql, label) => ({
      ...parsed,
      sql,
      label,
      route: "fields",
      details: label,
    });
    if (
      s.oid &&
      s.status &&
      Object.keys(s).length === 2 &&
      terms.includes("status")
    )
      return fieldResult(projection(["status"], s.oid), "order status");
    if (
      s.oid &&
      Object.keys(s).length === 1 &&
      /\bcategories\b/.test(terms) &&
      /\b(?:how many|number|count)\b/.test(terms)
    )
      return fieldResult(
        compile({ metric: "categories", group: "none", paid: false }, s),
        "category count",
      );
    if (
      s.product &&
      Object.keys(s).length === 1 &&
      /\b(?:department|category|section)\b/.test(text) &&
      !/\bprice\b/.test(text)
    )
      return fieldResult(
        catalog("department", null, s.product),
        "product category",
      );
    if (s.category && Object.keys(s).length === 1) {
      if (/\b(?:average|mean)\b/.test(text) && /\bprice/.test(text))
        return fieldResult(catalog("mean", s.category), "catalog average");
      if (/\b(?:difference|gap)\b/.test(text) && /\bprice/.test(text))
        return fieldResult(
          catalog("spread", s.category),
          "catalog price difference",
        );
      if (/\bone of each\b/.test(text))
        return fieldResult(catalog("sum", s.category), "catalog total");
    }
    if (
      Object.keys(s).every((k) => k === "state") &&
      /\b(?:registered|on file|directory|live|reside)\b/.test(text) &&
      /\b(?:each|every|by|per)\s+(?:city|state)/.test(text)
    )
      return fieldResult(
        directory(/\bcity\b/.test(text) ? "city" : "state", s),
        "registered customers",
      );
    const metadata = fieldsForOrder(text, s);
    if (metadata)
      return {
        ...parsed,
        sql: projection(metadata, s.oid),
        label: "order fields",
        route: "fields",
        details: metadata.join(" · "),
      };
    const run = classifier(words);
    const axes = run.heads.map((dist, i) => maxLabel(dist, composer.labels[i]));
    const make = (plan) => ({
      ...parsed,
      sql: compile(plan, s),
      label: [plan.group, plan.metric].join("."),
      route: "composed",
      attention: run.attention,
      plan,
      axes,
    });
    const plain = !s.n && !s.oid && !s.cost && !s.low && !s.high;
    if (
      plain &&
      !/\b(?:monthly|yearly|per month|per day|by month|per state|by state|per city|by city)\b/.test(
        text,
      )
    ) {
      if (
        /\b(?:average|mean|largest|smallest|biggest|maximum|minimum)\b/.test(
          text,
        ) &&
        /\b(?:orders?|baskets?)\b/.test(text) &&
        !/\b(?:products?|dates?|months?|prices?|orders per|rank|top|days?|states?|customer id)\b/.test(
          text,
        )
      ) {
        if (
          /\b(?:value|dollar|dollars|spend|spent|amount|money|total|size|units)\b/.test(
            text,
          )
        )
          return make({
            metric: /\bunits\b/.test(terms) ? "units" : "revenue",
            group: "order",
            outer: /average|mean/.test(text)
              ? "AVG"
              : /smallest|minimum/.test(text)
                ? "MIN"
                : "MAX",
          });
      }
      if (
        s.product &&
        /\b(?:average|mean)\b/.test(terms) &&
        /\b(?:per unit|weight by units|unit price)\b/.test(text)
      )
        return make({ metric: "unitvalue", group: "none" });
      if (
        (s.product || s.person) &&
        /\b(?:recently|last|latest|most recent)\b/.test(text) &&
        /\b(?:when|date|day)\b/.test(terms) &&
        !/\b(?:id|ids|number)\b/.test(text)
      )
        return make({
          metric: "last",
          group: "none",
          paid: !/\ball statuses\b/.test(text),
        });
      if (
        s.person &&
        /\bdistinct products\b/.test(terms) &&
        /\b(?:how many|count)\b/.test(terms)
      )
        return make({ metric: "products", group: "none" });
      if (
        s.product &&
        /\b(?:dollars?|revenue|take in|earn|earnings)\b/.test(text) &&
        !/\b(?:per|each|average|low|highest|list|cost|priced?|cheapest|discount)\b/.test(
          text,
        ) &&
        s.start
      )
        return make({ metric: "revenue", group: "none" });
      if (
        s.start &&
        /\b(?:order total in dollars|total sales dollars|total revenue)\b/.test(
          text,
        ) &&
        !/\b(?:per|each|by|every|grouped|top|monthly|rank|breakdown|month)\b/.test(
          text,
        )
      )
        return make({ metric: "revenue", group: "none" });
    }
    if (
      s.n &&
      /\b(?:orders|baskets)\b/.test(text) &&
      /\b(?:contained|included|exactly|had)\b/.test(text) &&
      /\b(?:categories|products|items|line|units)\b/.test(text) &&
      !/\b(?:customers|buyers|who|top|rank)\b/.test(text)
    ) {
      const metric = /\bcategories\b/.test(text)
        ? "categories"
        : /\b(?:line|of the item)\b/.test(text)
          ? "lineunits"
          : /\b(?:products|items)\b/.test(text)
            ? "products"
            : "units";
      return make({
        metric,
        group: "order",
        comparison: /\bexactly\b/.test(text)
          ? "equal"
          : /\bmore than\b/.test(text)
            ? "over"
            : "atleast",
        cutoff: s.n,
        countGroups: true,
      });
    }
    if (
      s.n &&
      /\bexactly\b/.test(text) &&
      /\bproducts?\b/.test(terms) &&
      /\bunits\b/.test(terms)
    )
      return make({
        group: "product",
        metric: "units",
        comparison: "equal",
        cutoff: s.n,
        keysOnly:
          /\b(?:names|names only)\b/.test(text) &&
          !/\bwith (?:totals|counts)\b/.test(text),
      });
    // Single-day order counts and status histories can be ambiguous in v2.
    if (
      !s.oid &&
      !s.n &&
      !s.cost &&
      !s.low &&
      !s.high &&
      !s.day &&
      !s.person &&
      !s.product &&
      !s.category &&
      !s.state &&
      !s.start &&
      !s.status &&
      /^(?:how much |total |overall |storewide )?(?:sales|revenue|sales dollars|units sold)(?: ever| total| overall| storewide)?$/.test(
        terms,
      )
    )
      return make({
        group: "none",
        metric: terms.includes("units") ? "units" : "revenue",
      });
    if (
      s.day &&
      !s.state &&
      !s.category &&
      !s.product &&
      !s.person &&
      !s.cost &&
      !s.n &&
      /\borders\b/.test(terms) &&
      !/\b(?:customers?|status split|sales|units|dollars|revenue|average)\b/.test(
        terms,
      ) &&
      (!/\bstatus(?:es)?\b/.test(terms) ||
        /\b(?:regardless|any|all)\b/.test(terms))
    )
      return make({ group: "none", metric: "orders", paid: false });
    if (
      s.person &&
      s.status &&
      !s.start &&
      !s.day &&
      !s.category &&
      !s.product &&
      !s.state &&
      !s.n &&
      !s.cost &&
      /\b(?:placed?|orders?|id)\b/.test(terms) &&
      !/\b(?:first|last|earliest|total|spend|how many|count|recent|average|units|number of)\b/.test(
        terms,
      )
    ) {
      const p = spec.plans.find((p) => p.label === "customer_orders");
      const sql = p.sql.replace(
        /@(person|status)\b/g,
        (_, key) => "'" + s[key].replaceAll("'", "''") + "'",
      );
      return {
        ...parsed,
        sql,
        label: "customer orders",
        route: "fields",
        details: "order ID · date",
      };
    }
    const plan = aggregateSpec(text, terms, s, axes);
    if (plan) return make(plan);
    return guided.predictV2(input);
  }
  return { predict, baseline: guided.predictV2 };
}
