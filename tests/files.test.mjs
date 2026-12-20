import { test } from "node:test";
import assert from "node:assert/strict";
import initSqlJs from "../web/vendor/sql-wasm.js";
import {
  describeTable,
  readDelimited,
  openTableFile,
  importTable,
} from "../web/files.mjs";
import { filePlan } from "../web/table.mjs";

const SQL = await initSqlJs();
const source =
  "Region,Sales,Order Date,Product ID,Cost of Goods\nEast,20,2024-02-01,001,12\nWest,50,2024-01-01,002,60\nEast,20,2023-02-01,002,16\nEast,,2023-02-15,002,8";
function setup(t, csv = source) {
  const d = describeTable(readDelimited(csv)),
    db = importTable(SQL, d);
  t.after(() => db.close());
  const plan = (q) => filePlan(q, d.columns);
  return { db, d, plan, run: (q) => db.exec(plan(q).sql)[0]?.values || [] };
}
test("preserve multiline fields, quotes and header order", () => {
  assert.deepEqual(
    readDelimited('\uFEFFA;B\r\n"line 1\nline 2";"a;""a"""\r\n'),
    [
      ["A", "B"],
      ["line 1\nline 2", 'a;"a"'],
    ],
  );
  assert.deepEqual(readDelimited("A\tB\n03\t\n\n"), [
    ["A", "B"],
    ["03", ""],
  ]);
});
test("infer conservatively and retain leading zeros", (t) => {
  const { d, run } = setup(t);
  assert.deepEqual(
    d.columns.map((c) => c.kind),
    ["text", "number", "date", "text", "number"],
  );
  assert.equal(d.columns[1].blank, 1);
  assert.deepEqual(run("Show first 1 rows"), [
    ["East", 20, "2024-02-01", "001", 12],
  ]);
  assert.deepEqual(run("Count distinct Product ID"), [[2]]);
  assert.deepEqual(run("Count rows where Sales is missing"), [[1]]);
  assert.deepEqual(run("Count Sales"), [[3]]);
  assert.deepEqual(run("Average Sales"), [[30]]);
  assert.deepEqual(run("How many rows?"), [[4]]);
});
test("rankings, different dimensions and date periods", (t) => {
  const { run } = setup(t);
  assert.deepEqual(run("Which region has the highest Sales?"), [["West", 50]]);
  assert.deepEqual(run("Top 2 regions by total Sales"), [
    ["West", 50],
    ["East", 40],
  ]);
  assert.deepEqual(run("Top 2 Region by Count rows"), [
    ["East", 3],
    ["West", 1],
  ]);
  assert.deepEqual(run("Bottom 1 regions by Sales"), [["East", 40]]);
  assert.deepEqual(run("Sum Sales for each Region"), [
    ["East", 40],
    ["West", 50],
  ]);
  assert.deepEqual(run("Sales by month of Order Date"), [
    ["2023-02", 20],
    ["2024-01", 50],
    ["2024-02", 20],
  ]);
  assert.deepEqual(run("monthly sales"), run("Sales by month of Order Date"));
  assert.deepEqual(run("Average Cost of Goods by region in 2024"), [
    ["East", 12],
    ["West", 60],
  ]);
  assert.deepEqual(run("Maximum Sales for East"), [[20]]);
  assert.deepEqual(run("Count rows where Sales > $25"), [[1]]);
  assert.deepEqual(
    run("Sum Sales where Region = East and Order Date >= 2024-01-01"),
    [[20]],
  );
});
test("reject unknown fields, dropped qualifiers, invalid dates and inconsistent limits", (t) => {
  const { plan } = setup(t);
  for (const q of [
    "Sum sales by country",
    "Total sales in 2024 except East",
    "Count rows where Region = East or 1=1",
    "Count rows where Sales > 5 and Unknown = 7",
    "Sales by Region by Product ID",
    "Sum of Region",
    "Sales where Order Date = 2025-02-30",
    "top 0 Sales",
    "bottom 101 Region by sales",
    "Count rows where Sales > 20 or Sales < 4",
    "Sum Sales where Region = East except refunds",
    "Sum Sales where Region = East and",
    "sum sales by region where Sales > 100 and Region = East or Region = West",
    "DROP TABLE dataset",
    "Top 3 regions by sales ascending",
  ])
    assert.throws(() => plan(q), Error, q);
});
test("file data and quoted labels cannot change the query structure", (t) => {
  const { run, db } = setup(
    t,
    'Order,Value,"A ""quoted"" label"\nO\'Neil,"$1,280.50",6\nX,100,10',
  );
  assert.deepEqual(run("Sum Value where Order = O'Neil"), [[1280.5]]);
  assert.deepEqual(run('Sum A "quoted" label'), [[16]]);
  assert.deepEqual(run('Count rows where Order = "\' OR 1=1 --"'), [[0]]);
  assert.throws(() => db.run("DELETE FROM dataset"), /readonly/i);
  assert.deepEqual(run("Count rows"), [[2]]);
});
test("reject ambiguous and structurally invalid documents", async () => {
  for (const csv of [
    "a,A\n1,2",
    "First Name,first_name\n1,2",
    "a,b\n1",
    "a,b\n1,2,3",
    "a,\n1,2",
    "A\n",
    'A\n"missing',
    "A\nx\0y",
  ])
    assert.throws(() => describeTable(readDelimited(csv)));
  await assert.rejects(
    openTableFile({ name: "large.csv", size: 13 * 1024 * 1024 }),
    /12 MB/,
  );
  await assert.rejects(
    openTableFile({
      name: "test.xlsx",
      size: 3,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }),
    /xlsx/i,
  );
});
