import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { createRetail } from "../web/retail.mjs";
import { describeTable, importTable, readDelimited } from "../web/files.mjs";
import { filePlan } from "../web/table.mjs";
import { findTies, tieMessage } from "../web/ties.mjs";
import { model } from "../tools/runtime.mjs";

const SQL = await initSqlJs();
const reader = (db) => (sql) => {
  const { columns = [], values = [] } = db.exec(sql)[0] ?? {};
  return { cols: columns, rows: values };
};
const store = reader(
  new SQL.Database(readFileSync(new URL("../data/retail.db", import.meta.url))),
);
const ask = createRetail(model("guided"), model("composer"));
const retail = (q) => tieMessage(findTies(ask(q).sql, store));
function sheet(t, csv) {
  const table = describeTable(readDelimited(csv));
  const db = importTable(SQL, table);
  t.after(() => db.close());
  return (q) =>
    tieMessage(findTies(filePlan(q, table.columns).sql, reader(db)));
}

test("the store names the product that ties for best seller", () => {
  const { sql } = ask("Which product sells the most?");
  assert.deepEqual(store(sql).rows, [["Lemonade", 515]]);
  assert.equal(
    retail("Which product sells the most?"),
    "Tied at 515: River Lemonade has the same units.",
  );
  assert.match(retail("Top product by units sold"), /River Lemonade/);
});
test("a clear winner has no tie message", () => {
  for (const q of [
    "Top product by revenue",
    "Total revenue in 2024",
    "How many orders over $500?",
    "Show monthly sales for Audio in Indiana in 2024.",
  ])
    assert.equal(retail(q), "", q);
});
test("ties are checked inside each category", () => {
  const found = findTies(
    ask("Best selling product in each category").sql,
    store,
  );
  const rows = store(
    "SELECT p.category, p.name, SUM(i.quantity) u FROM orders o JOIN order_items i USING(order_id) JOIN products p USING(product_id) WHERE o.status='completed' GROUP BY p.product_id",
  ).rows;
  let expected = 0;
  for (const c of new Set(rows.map((r) => r[0]))) {
    const units = rows.filter((r) => r[0] === c).map((r) => r[2]);
    expected += units.filter((u) => u === Math.max(...units)).length - 1;
  }
  assert.equal(found?.rows.length ?? 0, expected);
});
test("your own file shows ties in both directions and past the limit", (t) => {
  const tie = sheet(
    t,
    "Rep,Region,Sales\nAna,East,100\nBo,West,100\nCy,North,40\nDi,South,40\n",
  );
  assert.equal(
    tie("Which Region has the highest Sales?"),
    "Tied at 100: West has the same sum of Sales.",
  );
  assert.equal(
    tie("Bottom 1 Region by Sales"),
    "Tied at 40: South has the same sum of Sales.",
  );
  assert.equal(tie("Top 2 Region by Sales"), "");
  assert.match(tie("Top 3 Region by Sales"), /^Tied at 40: South /);
  assert.equal(tie("Top 9 Region by Sales"), "");
  assert.equal(tie("Sum Sales by Region"), "");
  assert.equal(
    tie("Top 1 Sales"),
    "Tied at 100: 1 more row has the same Sales.",
  );
});
test("rounding noise does not hide a tie, and blanks do not make one", (t) => {
  const cents = sheet(t, "Item,Amount\nA,0.1\nA,0.2\nB,0.3\nC,\nD,\n");
  assert.match(cents("Top 1 Item by Amount"), /^Tied at 0\.3: /);
  assert.equal(cents("Top 3 Item by Amount"), "");
});
test("long ties are counted, not listed", (t) => {
  const rows = Array.from({ length: 150 }, (_, i) => `n${i},1`);
  const tie = sheet(t, "Name,Score\n" + rows.join("\n") + "\n");
  assert.equal(
    tie("Top 1 Name by Score"),
    "Tied at 1: at least 100 others have the same sum of Score.",
  );
});
test("quoted text that looks like a ranking is left alone", (t) => {
  const tie = sheet(t, 'Name,Score\n"x ORDER BY 2 DESC LIMIT 1",1\nb,1\n');
  assert.equal(tie('Sum Score where Name = "x ORDER BY 2 DESC LIMIT 1"'), "");
});
test("the command line prints the tie", () => {
  const out = execFileSync(
    "node",
    ["tools/query.mjs", "Which product sells the most?"],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  assert.match(out, /River Lemonade has the same units/);
});
