import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { createRetail } from "../web/retail.mjs";
import { model } from "../tools/runtime.mjs";

const SQL = await initSqlJs();
const db = new SQL.Database(
  readFileSync(new URL("../data/retail.db", import.meta.url)),
);
const rows = (sql) => db.exec(sql)[0]?.values ?? [];
const one = (sql) => rows(sql)[0][0];
const ask = createRetail(model("guided"), model("composer"));

const every = /every order status/;
const completed = /completed orders only/;

test("counting orders covers every status, whatever the filter", () => {
  const total =
    "SELECT order_id FROM order_items GROUP BY order_id HAVING SUM(quantity * unit_price_cents) > 50000";
  const march = "ordered_on LIKE '2025-03-%'";
  for (const [question, expected] of [
    ["How many orders in March 2025?", `WHERE ${march}`],
    ["How many orders over $500?", `WHERE order_id IN (${total})`],
    [
      "How many orders over $500 in March 2025?",
      `WHERE ${march} AND order_id IN (${total})`,
    ],
  ]) {
    const out = ask(question);
    assert.equal(
      one(out.sql),
      one("SELECT COUNT(*) FROM orders " + expected),
      question,
    );
    assert.match(out.scope, every, question);
  }
});
test("a customer has the same order count in a list and in a threshold", () => {
  const list = new Map(
    rows(ask("Orders by customer").sql).map(([id, , n]) => [id, n]),
  );
  const over = rows(ask("Customers with more than 3 orders").sql);
  assert.equal(over.length, [...list.values()].filter((n) => n > 3).length);
  for (const [id, , n] of over) assert.equal(n, list.get(id));
});
test("orders for a category agree with the category breakdown", () => {
  const audio = rows(ask("Orders by category in 2025").sql).find(
    ([name]) => name === "Audio",
  )[1];
  const out = ask("How many orders in Audio in 2025?");
  assert.equal(one(out.sql), audio);
  assert.match(out.scope, completed);
});
test("money, units and buyers use completed orders", () => {
  for (const q of [
    "Total revenue in 2025",
    "Units sold in 2025",
    "Average order value",
    "Largest order",
    "Which product sells the most?",
    "How many customers ordered in 2025?",
    "How many customers bought more than 5 items?",
    "Top 5 states by revenue",
  ])
    assert.match(ask(q).scope, completed, q);
  assert.equal(
    one(ask("How many customers ordered in 2025?").sql),
    one(
      "SELECT COUNT(DISTINCT customer_id) FROM orders WHERE status = 'completed' AND ordered_on LIKE '2025-%'",
    ),
  );
});
test("the words in the question win over the default", () => {
  const count = (where) => one("SELECT COUNT(*) FROM orders WHERE " + where);
  const march = "ordered_on LIKE '2025-03-%'";
  for (const [q, expected, scope] of [
    [
      "How many completed orders in March 2025?",
      count(march + " AND status = 'completed'"),
      completed,
    ],
    [
      "How many cancelled orders in March 2025?",
      count(march + " AND status = 'cancelled'"),
      /cancelled orders only/,
    ],
    [
      "How many orders in March 2025 regardless of status?",
      count(march),
      every,
    ],
    ["How many completed orders over $500?", 2552, completed],
    [
      "How many orders over $500 including all statuses?",
      one(ask("How many orders over $500?").sql),
      every,
    ],
    [
      "Total revenue in 2025 including all statuses",
      one(
        "SELECT SUM(quantity * unit_price_cents) / 100.0 FROM order_items JOIN orders USING (order_id) WHERE ordered_on LIKE '2025-%'",
      ),
      every,
    ],
    [
      "How many customers ordered in 2025 regardless of status?",
      one(
        "SELECT COUNT(DISTINCT customer_id) FROM orders WHERE ordered_on LIKE '2025-%'",
      ),
      every,
    ],
  ]) {
    const out = ask(q);
    assert.equal(one(out.sql), expected, q);
    assert.match(out.scope, scope, q);
  }
  assert.throws(() =>
    ask("How many completed orders in March 2025 regardless of status?"),
  );
});
test("a list of large orders shows the status of each one", () => {
  const out = ask("Show orders over $500");
  const { columns, values } = db.exec(out.sql)[0];
  const status = columns.indexOf("status");
  assert.ok(status > 0);
  assert.equal(new Set(values.map((r) => r[status])).size, 3);
});
test("every answer that reads orders says which statuses it used", () => {
  for (const q of [
    "Orders by month in 2025",
    "Top 5 states by orders",
    "Which customer placed the most orders?",
    "Show monthly sales for Audio in Indiana in 2024.",
    "How much did Emma O'Neil spend in 2023?",
  ]) {
    const out = ask(q);
    assert.match(
      out.scope,
      out.sql.includes("'completed'") ? completed : every,
      q,
    );
  }
  for (const q of [
    "Orders by status",
    "What percentage of orders were cancelled?",
    "Show customer name, date and status for order #902.",
    "What is the cheapest product?",
  ])
    assert.equal(ask(q).scope, "", q);
});
