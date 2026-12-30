import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describeTable, readDelimited } from "../web/files.mjs";
import { filePlan } from "../web/table.mjs";
import { adaptSheetPlan } from "../web/adapt.mjs";
import { createSheetPlanner } from "../web/intent.mjs";

const csv = 'Region,Sales,Order Date\nNorth  East,10,2025-03-01\nNorth East,99,2025-03-01\nO\'Neil,7,2025-03-01\nNorth  East,52,2025-04-01';
const table = describeTable(readDelimited(csv));
function run(t, question, plan = filePlan) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec('CREATE TABLE dataset ("Region" TEXT, "Sales" REAL, "Order Date" TEXT)');
  const insert = db.prepare("INSERT INTO dataset VALUES (?, ?, ?)");
  for (const row of table.rows) insert.run(row[0], Number(row[1]), row[2]);
  const query = plan(question, table.columns);
  return db.prepare(query.sql).all().map(row => Object.values(row));
}
test("quoted double spaces select the exact stored region", t => {
  assert.deepEqual(run(t, 'Sum Sales where Region = "North  East"'), [[62]]);
});
test("single-space region remains separate", t => {
  assert.deepEqual(run(t, 'Sum Sales where Region = "North East"'), [[99]]);
});
test("single-quoted filter preserves repeated spaces", t => {
  assert.deepEqual(run(t, "Sum Sales where Region = 'North  East'"), [[62]]);
});
test("date adaptation preserves the quoted literal", t => {
  assert.deepEqual(run(t, 'Sum Sales in March 2025 where Region = "North  East"', adaptSheetPlan(filePlan)), [[10]]);
});
test("extra whitespace outside a quote and apostrophes still work", t => {
  assert.deepEqual(run(t, "Sum   Sales  where  Region   =  O'Neil"), [[7]]);
});
test("model planner direct grammar retains both SQL and canonical prompt", t => {
  const planner = createSheetPlanner({}, () => { throw Error("should not invoke model"); });
  const question = 'Sum Sales where Region = "North  East"';
  assert.equal(planner(question, table.columns).canonical, question);
  assert.deepEqual(run(t, question, planner), [[62]]);
});
