import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { describeTable, readDelimited, importTable } from "../web/files.mjs";
import { adaptSheetPlan } from "../web/adapt.mjs";
import { fileMethods } from "../tools/file_methods.mjs";
import { sheets } from "../tools/transfer_cases.mjs";

const SQL = await initSqlJs();
const methods = fileMethods(
  JSON.parse(readFileSync(new URL("../models/intent.json", import.meta.url))),
);
const plan = adaptSheetPlan(methods.v5);
const sample = `OrderID,OrderDate,SalesAmount,ItemName,UnitsSold,Territory
A,2024-02-01T00:00:00,320,Desk,1,South
A,2024-02-01T00:00:00,250,Chair,2,South
B,2024-02-29T23:59:59,500,Desk,4,East
C,2024-03-01T00:00:00,700,Chair,8,South
D,2023-02-28T12:00:00,201,Desk,5,North`;
function setup(t, csv = sample) {
  const table = describeTable(readDelimited(csv));
  const db = importTable(SQL, table);
  t.after(() => db.close());
  const ask = (q) => plan(q, table.columns);
  const values = (q) => db.exec(ask(q).sql)[0]?.values ?? [];
  function choices(q) {
    assert.throws(
      () => ask(q),
      (err) => Boolean(err.choices?.length),
    );
    try {
      ask(q);
    } catch (e) {
      return e.choices;
    }
  }
  return { ask, values, choices };
}
test("Count whole baskets after filtering their lines, preserving the drill-down", (t) => {
  const { ask, values } = setup(t);
  const q = "How many orders over $500 in February 2024?";
  assert.deepEqual(values(q), [[1]]);
  assert.deepEqual(values(ask(q).breakdown), [
    ["A", 570],
    ["B", 500],
  ]);
  assert.deepEqual(values(ask(q).canonical), [[1]]);
  assert.deepEqual(values("Count orders at least $500 in Feb. 2024"), [[2]]);
  assert.deepEqual(values("Average sales per order in February 2024"), [[535]]);
  assert.deepEqual(
    values("Average order value in February 2024 where Region = East"),
    [[500]],
  );
  assert.deepEqual(
    values("How many orders over $500 in February 2024 where Product = Desk?"),
    [[0]],
  );
});
test("Skip missing amounts and IDs, compare cents, handle zero qualifying orders", (t) => {
  const { values } = setup(
    t,
    `Order ID,Sales
A,0.1
A,0.2
B,0.31
C,
,700
D,1001.34`,
  );
  assert.deepEqual(values("Count orders over $0.30"), [[2]]);
  assert.deepEqual(values("Count orders over $1,001.33"), [[1]]);
  assert.deepEqual(values("Count orders under $0.30"), [[0]]);
  assert.deepEqual(values("Average sales per order where Order ID = C"), [
    [null],
  ]);
  assert.throws(() => values("Count orders over $1,20"));
});
test("Calendar boundaries use the complete final day, including leap day", (t) => {
  const { values, ask } = setup(t);
  assert.deepEqual(values("What were sales in February 2024?"), [[1070]]);
  assert.deepEqual(values("Sum revenue on 2024-02-29"), [[500]]);
  assert.deepEqual(
    values("Total sales from February 2024 through March 2024"),
    [[1770]],
  );
  assert.deepEqual(values("Count rows between 2024-02-29 and 2024-03-01"), [
    [2],
  ]);
  assert.deepEqual(values("Sum sales in Q1 2024 by region"), [
    ["East", 500],
    ["South", 1270],
  ]);
  assert.deepEqual(values("Total units in 2023"), [[5]]);
  assert.throws(() => ask("Total units on 2023-02-29"), /valid calendar/);
  assert.throws(
    () => ask("Total units between 2024-03-01 and 2024-02-29"),
    /before/,
  );
  assert.throws(() => ask("Total sales in Q5 2024"));
});
test("Choosing a date, then net or gross, preserves grouping and the text filter", (t) => {
  const { choices, values } = setup(t, sheets.budget[0]);
  const dates = choices("Sum revenue in Q1 2025 by Region where Region = West");
  assert.equal(dates.length, 2);
  const totals = dates.map((date) => choices(date).map((q) => values(q)));
  assert.deepEqual(totals, [
    [[["West", 1100]], [["West", 1030]]],
    [[["West", 200]], [["West", 160]]],
  ]);
});
test("The order threshold asks for a sales column when revenue is ambiguous", (t) => {
  const { choices, values } = setup(
    t,
    "Order ID,Gross Sales,Net Sales,Region\nA,2000,1500,South\nB,1200,850,West",
  );
  const options = choices("How many orders over $1,000 where Region = West?");
  assert.deepEqual(
    options.map((q) => values(q)),
    [[[1]], [[0]]],
  );
});
test("IDs are distinct per group, rows and nonblank cells stay available", (t) => {
  const { values, choices } = setup(
    t,
    `week_ending,sku,territory,actual_units,forecast_units
2025-01-09,01,North,9,8
2025-01-16,01,North,2,4
2025-01-30,02,West,5,7
2025-01-30,,North,8,2`,
  );
  assert.deepEqual(values("How many SKUs?"), [[2]]);
  assert.deepEqual(values("Count rows"), [[4]]);
  assert.deepEqual(values("Count SKU"), [[3]]);
  assert.deepEqual(values("How many SKUs by region in January 2025?"), [
    ["North", 1],
    ["West", 1],
  ]);
  assert.deepEqual(values("How many SKUs in 2025 where region = North?"), [
    [1],
  ]);
  assert.deepEqual(
    choices("How many units did we sell in 2025 where region = North?").map(
      (q) => values(q),
    ),
    [[[19]], [[14]]],
  );
});
test("Current status does not imply a date of resolution", (t) => {
  const { values, choices } = setup(t, sheets.service[0]);
  const q = choices("How many tickets were closed in February 2024?");
  assert.match(q[0], /using .Created Date./);
  assert.deepEqual(values(q[0]), [[1]]);
  assert.deepEqual(values("How many high priority tickets are open?"), [[2]]);
  assert.deepEqual(values("How many open tickets by Team?"), [
    ["Apps", 2],
    ["Network", 1],
  ]);
});
test("Unclear selling measure prompts for units or money, retaining the period", (t) => {
  const { values, choices } = setup(t);
  const options = choices("Which product sells the most in February 2024?");
  assert.deepEqual(
    options.map((q) => values(q)),
    [[["Desk", 5]], [["Desk", 820]]],
  );
  assert.deepEqual(
    choices("How many units in February 2024?").map((q) => values(q)),
    [[[7]], [[3]]],
  );
});
test("Quoted values are not rewritten as headers or treated as extra filters", (t) => {
  const { values } = setup(
    t,
    `Posted Date,Dept,Supplier,Expense Amount
2025-04-05,IT,Sales and Marketing,100
2025-04-30,IT,O'Brien,200
2025-05-01,IT,Sales and Marketing,300`,
  );
  assert.deepEqual(
    values(
      'Sum spend in April 2025 where vendor = "Sales and Marketing" and department = IT',
    ),
    [[100]],
  );
  assert.deepEqual(
    values('Total expenses in April 2025 where supplier = "O\'Brien"'),
    [[200]],
  );
});
test("Do not discard exclusions or accept missing and malformed conditions", (t) => {
  const { ask, values } = setup(t);
  for (const q of [
    "How many orders over $500 excluding returns?",
    "Sum revenue in Q1 2024 except East",
    "Total sales in 2024 where region = East and",
    "Total sales in 2024 where region = East or South",
    "Count orders over $500 where UnitsSold > 1; DELETE FROM dataset",
    "How many orders over $1,000.02 and below $5,000?",
    "How many orders over $500 in Q1 2024 where",
    "Sum sales in March",
    "Count orders over $500 in 2024 using Missing",
    'Sum revenue in Q1 2024 where product = "Desk',
  ])
    assert.throws(() => ask(q), q);
  assert.deepEqual(values("Count rows"), [[5]]);
});

test("Sales alternatives keep split orders, row totals and grouped rankings separate", (t) => {
  const { choices, values, ask } = setup(t);
  const options = choices("MOST SALE IN FEBRUARY 2024");
  assert.deepEqual(choices("most sales in February 2024?"), options);
  assert.deepEqual(
    options.map((q) => values(q)),
    [
      [["A", 570]],
      [["Desk", 820]],
      [["2024-02", 1070]],
      [["Desk", 5]],
      [["South", 570]],
      [[1070]],
    ],
  );
  assert.deepEqual(values("Largest order in February 2024"), [["A", 570]]);
  assert.deepEqual(values("Most sale in 2024 by product"), [["Chair", 950]]);
  assert.deepEqual(
    choices("Most sales in February 2024 where region = East").map((q) =>
      values(q),
    ),
    [
      [["B", 500]],
      [["Desk", 500]],
      [["2024-02", 500]],
      [["Desk", 4]],
      [["East", 500]],
      [[500]],
    ],
  );
  for (const q of [
    "Most sales in February 2024 where region = East or North",
    "Most sales in 2024 excluding refunds",
    "Most sale in 2024 where region = East and",
    "Most sales in 2024 by missing",
  ])
    assert.throws(
      () => ask(q),
      (e) => !e.sales,
      q,
    );
});
test("Sales choices preserve the date and amount selected by the user", (t) => {
  const { choices, values } = setup(t, sheets.budget[0]);
  const byDate = choices("Most sale in Q1 2025 where Region = West");
  const byMetric = choices(byDate.find((q) => q.includes("Ship Date")));
  const options = choices(byMetric.find((q) => q.includes("Net Sales")));
  assert.ok(
    options.every(
      (q) =>
        q.includes("Net Sales") &&
        q.includes("Ship Date") &&
        q.includes("West"),
    ),
  );
  assert.deepEqual(
    options.map((q) => values(q)),
    [[[160]], [["2025-02", 160]], [["West", 160]], [[160]]],
  );
});
test("Unidentified orders never turn into rows by accident, and Year is respected", (t) => {
  const { choices, values, ask } = setup(
    t,
    "Year,Sale,City\n2025,5,Hill\n2024,100,View\n2025,6,Hill",
  );
  const options = choices("MOST SALE IN 2025");
  assert.deepEqual(
    options.map((q) => values(q)),
    [[[6]], [["Hill", 11]], [[11]]],
  );
  assert.throws(() => ask("Largest order in 2025"), /Order ID/);
  assert.deepEqual(values("Highest sale in 2025"), [[6]]);
});
