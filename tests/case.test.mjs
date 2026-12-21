import test from "node:test";
import assert from "node:assert/strict";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { describeTable, importTable, readDelimited } from "../web/files.mjs";
import { filePlan } from "../web/table.mjs";
import { adaptSheetPlan } from "../web/adapt.mjs";

const SQL = await initSqlJs();
function sheet(t, csv) {
  const table = describeTable(readDelimited(csv));
  const db = importTable(SQL, table);
  t.after(() => db.close());
  const plan = (q) => filePlan(q, table.columns);
  return {
    plan,
    columns: table.columns,
    rows: (q) => db.exec(plan(q).sql)[0].values,
    run: (sql) => db.exec(sql)[0].values,
  };
}
const mixed =
  "Region,Sales,Order ID\nWest,125,A1\nwest,50,a1\nEast,90,B2\nEAST,20,C3\n,5,D4";

test("a breakdown and a filter give the same total", (t) => {
  const { rows } = sheet(t, mixed);
  assert.deepEqual(rows("Sum Sales by Region"), [
    [null, 5],
    ["EAST", 110],
    ["West", 175],
  ]);
  assert.deepEqual(rows("Sum Sales where Region = west"), [[175]]);
});
test("rankings and distinct counts combine the spellings", (t) => {
  const { rows } = sheet(t, mixed);
  assert.deepEqual(rows("Top 1 Region by Sales"), [["West", 175]]);
  assert.deepEqual(rows("Count distinct Region"), [[2]]);
  assert.deepEqual(rows("Count distinct Order ID by Region"), [
    [null, 1],
    ["EAST", 2],
    ["West", 1],
  ]);
});
test("the answer says that spellings were combined", (t) => {
  const { plan } = sheet(t, mixed);
  assert.match(plan("Sum Sales by Region").details, /“West” and “west”/);
  assert.doesNotMatch(plan("Sum Sales").details, /capital/);
});
test("a file with one spelling keeps its SQL", (t) => {
  const { plan } = sheet(t, "Region,Sales\nWest,125\nEast,90");
  const { sql, details } = plan("Sum Sales by Region");
  assert.doesNotMatch(sql, /NOCASE/);
  assert.doesNotMatch(details, /capital/);
});
test("order totals join lines whose IDs differ only in capital letters", (t) => {
  const { columns, run } = sheet(t, mixed);
  const ask = adaptSheetPlan(filePlan);
  const out = ask("How many orders over $150?", columns);
  assert.deepEqual(run(out.sql), [[1]]);
  assert.match(out.details, /“A1” and “a1”/);
});
