import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, projection } from "../web/compiler.mjs";
import { predict, baseline } from "../tools/runtime.mjs";
for (const [id, value] of [
  ["month", "month"],
  ["category", "p.category"],
  ["city", "c.city"],
  ["date", "o.ordered_on"],
  ["customer", "c.customer_id"],
  ["state", "c.state"],
]) {
  test("Group sales by " + id, () => {
    const sql = compile(
      { group: id, metric: "revenue", limit: 3, sort: "high" },
      { category: "Kitchen", start: "2024-01-01", end: "2025-01-01" },
    );
    assert.ok(sql.includes("GROUP BY " + value));
    assert.ok(sql.endsWith(" LIMIT 3;"));
    assert.ok(sql.includes("o.ordered_on < '2025-01-01'"));
    assert.ok(sql.includes("p.category = 'Kitchen'"));
    assert.ok(sql.includes("o.status = 'completed'"));
  });
}
test("Join order lines only when needed and count distinct orders", () => {
  const q = compile({ group: "category", metric: "orders" }, { state: "OH" });
  assert.match(q, /COUNT\(DISTINCT o.order_id\)/);
  assert.match(q, /JOIN customers/);
  assert.match(q, /JOIN order_items/);
  assert.match(q, /JOIN products/);
  assert.doesNotMatch(
    compile({ group: "date", metric: "orders" }, {}),
    / JOIN /,
  );
});
test("Guard rails prevent unsupported identifiers and limits", () => {
  for (const p of [
    { group: "all", metric: "orders" },
    { group: "date", metric: "toString" },
    { group: "status", metric: "orders", limit: -1 },
    { group: "date", metric: "units", limit: 500 },
  ])
    assert.throws(() => compile(p, {}));
  assert.throws(() => projection(["*"], 123));
  assert.throws(() => compile({ group: "city", metric: "units" }, { n: 2 }));
  assert.throws(() => projection(["date"], 1000000));
});
test("Money thresholds use integer cents", () => {
  const sql = compile(
    { group: "customer", metric: "revenue", comparison: "over", cutoff: 2512 },
    { cost: 2512, state: "TX" },
  );
  assert.match(sql, /HAVING SUM\(i.quantity \* i.unit_price_cents\) > 2512/);
});
test("Field selection preserves IDs and the status alone uses no unnecessary join", () => {
  assert.equal(
    projection(["status"], 23),
    "SELECT o.status FROM orders o WHERE o.order_id = 23;",
  );
  const fields = predict(
    "Show me the buyer name, date and status for order 902",
  );
  assert.equal(fields.route, "fields");
  assert.equal(fields.attention, undefined);
});
test("An apostrophe in a store name is escaped", () => {
  assert.match(
    predict("How much did Emma O'Neil spend in 2023?").sql,
    /Emma O''Neil/,
  );
});
test("The attention at each final token is a distribution", () => {
  for (const { words, attention } of [
    predict("Monthly revenue from Indiana in 2024"),
    baseline("Show monthly revenue in 2024."),
  ]) {
    assert.equal(attention.length, 4);
    for (const weights of attention) {
      assert.equal(weights.length, words.length + 2);
      assert.ok(Math.abs(weights.reduce((x, y) => x + y, 0) - 1) < 1e-5);
    }
  }
});
for (const q of [
  "",
  "; DROP TABLE products",
  "Update orders",
  "What are our profits in 2022?",
  "Orders on February 29, 2023",
  "Sales from 2025-05-10 to 2023-03-14",
  "Order #99999 status",
  "What is total revenue for 2098?",
  "Sales in both Ohio and Texas",
  "a".repeat(481),
]) {
  test("Refuse invalid input · " + q.slice(0, 36), () =>
    assert.throws(() => predict(q)),
  );
}
