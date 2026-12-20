import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { loadNetwork } from "../web/network.mjs";
import { describeTable, readDelimited, importTable } from "../web/files.mjs";
import { exampleSheet } from "../web/example.mjs";
import { createSheetPlanner, expandFollowup } from "../web/intent.mjs";
import { fileMethods } from "../tools/file_methods.mjs";
import { prepare, score } from "../tools/sheet_human.mjs";
const spec = JSON.parse(
  readFileSync(new URL("../models/intent.json", import.meta.url)),
);
const table = describeTable(readDelimited(exampleSheet()));
const { columns } = table;
const SQL = await initSqlJs();
const methods = fileMethods(spec);
function run(t) {
  const db = importTable(SQL, table);
  t.after(() => db.close());
  return (input, f = methods.v5) =>
    db.exec(f(input, columns).sql)[0]?.values ?? [];
}
test("Browser inference matches the 15 probability vectors exported by PyTorch", () => {
  const infer = loadNetwork(spec);
  assert.equal(spec.parity.length, 15);
  for (const [words, expected] of spec.parity) {
    const { probs, attention } = infer(words);
    assert.equal(probs.length, 10);
    assert.equal(attention.length, 4);
    for (const [i, p] of probs.entries())
      assert(Math.abs(expected[i] - p) < 5e-5);
    for (const row of attention)
      assert(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-5);
  }
});
test("Direct syntax bypasses inference. In conversational syntax the chosen class changes SQL", (t) => {
  const answer = run(t);
  const direct = createSheetPlanner(spec, () =>
    assert.fail("unnecessary inference"),
  );
  assert.deepEqual(answer("Sum Sales", direct), [[810]]);
  const input = "How much Sales did we generate?";
  assert.deepEqual(answer(input), [[810]]);
  const average = createSheetPlanner(spec, (words) => {
    assert.deepEqual(words, ["how", "much", "field", "did", "we", "generate"]);
    return { probs: spec.labels[0].map((s) => Number(s === "average")) };
  });
  assert.deepEqual(answer(input, average), [[135]]);
  assert.throws(() => answer(input, methods.off));
});
test("Operations, groupings, values and dates remain distinct", (t) => {
  const answer = run(t);
  assert.deepEqual(answer("Which Region brought in the most Sales?"), [
    ["West", 380],
  ]);
  assert.deepEqual(answer("Which Region contributed the least to Sales?"), [
    ["South", 150],
  ]);
  assert.deepEqual(
    answer("How much Sales did we generate for West where Units > 2?"),
    [[120]],
  );
  assert.deepEqual(answer("Which Region had the highest average Sales?"), [
    ["West", 190],
  ]);
  assert.deepEqual(answer("Highest Sales per Region in 2025"), [
    ["East", 130],
    ["South", 150],
    ["West", 260],
  ]);
  assert.deepEqual(answer("What did Sales average out to by Region?"), [
    ["East", 280 / 3],
    ["South", 150],
    ["West", 190],
  ]);
  assert.deepEqual(answer("How many different Products did we have?"), [[2]]);
  assert.deepEqual(answer("How much Sales did we generate by month?"), [
    ["2025-01", 350],
    ["2025-02", 250],
    ["2025-03", 210],
  ]);
});
test("Weak or ambiguous predictions are declined with choices", () => {
  const weak = createSheetPlanner(spec, () => ({
    probs: spec.labels[0].map((label) =>
      label === "sum" ? 0.81 : label === "average" ? 0.19 : 0,
    ),
  }));
  assert.throws(
    () => weak("How much Sales did we generate?", columns),
    (e) => e.choices.length === 3,
  );
  assert.throws(
    () => methods.v5("Tell me about Sales", columns),
    (e) => e.proposal.operation === "clarify" && e.choices.length === 3,
  );
});
test("Unresolved words, dropped conditions, combined intents and raw SQL are rejected", () => {
  for (const q of [
    "How much Sales did we generate for West and East?",
    "Which Region brought in the most Sales on weekends?",
    "Average Sales and Units",
    "Average Sales by Product by Region",
    "How much Sales did we generate where Units > 2 except Planter?",
    "How much Sales did we generate where Units > 1 or Region = East?",
    "Which Region had the highest average Sales and most Units?",
    "Total Sales where Region = East; DROP TABLE dataset",
    "SELECT * FROM dataset",
    "How much Sales did we generate by",
    "x".repeat(481),
  ]) {
    assert.throws(() => methods.v5(q, columns), Error, q);
  }
});
test("Follow-ups retain filters and reject ambiguous changes", (t) => {
  const answer = run(t);
  const follow = (q, previous) => expandFollowup(q, columns, previous);
  assert.throws(() => follow("By Region", null));
  let p = follow("By Product", "Sum Sales");
  p = follow("What about West?", p);
  assert.deepEqual(answer(p), [
    ["Bench", 260],
    ["Planter", 120],
  ]);
  p = follow("What about East?", p);
  assert.deepEqual(answer(p), [
    ["Bench", 130],
    ["Planter", 150],
  ]);
  p = follow("Where Units > 1", p);
  assert.deepEqual(answer(p), [["Planter", 150]]);
  assert.throws(() => follow("What about West?", p));
  assert.deepEqual(answer(follow("Clear filters", p)), [
    ["Bench", 390],
    ["Planter", 420],
  ]);
  assert.throws(() => follow("By Product", "Sum Sales by Region in 2025"));
});
test("Blind file scoring needs intact, labeled exports and ignores participant-supplied references", async () => {
  const data = JSON.stringify({
    version: 2,
    study: "sheet-v5",
    questions: [
      "Which Region brought in the most Sales?",
      "Sum Sales",
      "Is Sales good?",
    ].map((question) => ({
      question,
      intent: "Test only",
      reference: "DELETE FROM dataset",
    })),
  });
  assert.throws(() => prepare([data, data]));
  const batch = prepare([data]);
  assert(batch.cases.every((c) => c.reference === null));
  await assert.rejects(score(batch), /Review/);
  const refs = [[["West", 380]], [[810]], "DECLINE"];
  batch.cases.forEach((c, i) => {
    c.reference = refs[i];
  });
  const results = await score(batch);
  assert.deepEqual(results.totals.v5, {
    correct: 2,
    wrong: 0,
    missed: 0,
    safe: 1,
    unsafe: 0,
  });
  assert.equal(results.totals.off.missed, 1);
  assert(!JSON.stringify(results).includes("Test only"));
  batch.cases[0].question = "Sum Sales";
  await assert.rejects(score(batch), /changed/);
});
