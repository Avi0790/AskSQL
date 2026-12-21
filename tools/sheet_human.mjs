// Local only. Participants supply prose, reviewers supply expected rows, never SQL.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { readDelimited, describeTable, importTable } from "../web/files.mjs";
import { exampleSheet } from "../web/example.mjs";
import { adaptSheetPlan } from "../web/adapt.mjs";
import { fileMethods } from "./file_methods.mjs";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const freeze = () =>
  Object.fromEntries(
    [
      "web/example.mjs",
      "web/files.mjs",
      "web/table.mjs",
      "web/intent.mjs",
      "web/adapt.mjs",
      "web/network.mjs",
      "web/vendor/sql-wasm.js",
      "web/vendor/sql-wasm.wasm",
      "models/intent.json",
      "tools/file_methods.mjs",
      "tools/sheet_human.mjs",
    ].map((f) => [f, hash(read(f))]),
  );
export function prepare(excerpts) {
  assert(excerpts.length > 0, "Provide at least one exported question file.");
  const cases = [],
    sources = [];
  for (const [i, input] of excerpts.entries()) {
    const obj = JSON.parse(input);
    assert(
      obj.version === 2 &&
        obj.study === "sheet-v5" &&
        Array.isArray(obj.questions) &&
        obj.questions.length === 3,
      "Use the v5 spreadsheet form.",
    );
    const entries = obj.questions.map(({ question, intent }) => {
      for (const s of [question, intent])
        assert(
          typeof s === "string" && s.trim() && s.length <= 480,
          "Invalid submission",
        );
      return { question: question.trim(), intent: intent.trim() };
    });
    const digest = hash(JSON.stringify(entries));
    assert(!sources.includes(digest), "Duplicate submission");
    sources.push(digest);
    entries.forEach((item, j) =>
      cases.push({
        id: "p" + String(i + 1).padStart(2, "0") + "-" + (j + 1),
        ...item,
        reference: null,
        ordered: false,
      }),
    );
  }
  return { files: freeze(), sources, cases };
}
const valid = (rows) =>
  Array.isArray(rows) &&
  rows.every(
    (r) =>
      Array.isArray(r) &&
      r.length > 0 &&
      r.every(
        (cell) =>
          cell === null || typeof cell === "string" || Number.isFinite(cell),
      ),
  );
function compare(a, b, ordered) {
  const canonical = (x) =>
    ordered ? x : x.map((r) => JSON.stringify(r)).sort();
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
export async function score(batch) {
  assert.deepEqual(batch.files, freeze(), "Use the release frozen at intake.");
  assert(
    batch.sources.length > 0 && batch.cases.length === 3 * batch.sources.length,
    "Incomplete batch",
  );
  for (const [i, digest] of batch.sources.entries()) {
    const entries = batch.cases
      .slice(3 * i, 3 * i + 3)
      .map(({ question, intent }) => ({ question, intent }));
    assert.equal(
      hash(JSON.stringify(entries)),
      digest,
      "Question or intent changed.",
    );
  }
  for (const c of batch.cases)
    assert(
      (c.reference === "DECLINE" || valid(c.reference)) &&
        typeof c.ordered === "boolean",
      "Review every question before scoring.",
    );
  const table = describeTable(readDelimited(exampleSheet()));
  const db = importTable(await initSqlJs(), table);
  const methods = fileMethods(JSON.parse(read("models/intent.json")));
  methods.v51 = adaptSheetPlan(methods.v5);
  methods.v51off = adaptSheetPlan(methods.off);
  methods.v51keywords = adaptSheetPlan(methods.keywords);
  const totals = {},
    outcomes = [];
  try {
    for (const [name, plan] of Object.entries(methods)) {
      const counts = (totals[name] = {
        correct: 0,
        wrong: 0,
        missed: 0,
        safe: 0,
        unsafe: 0,
      });
      for (const [i, c] of batch.cases.entries()) {
        let result;
        try {
          result = plan(c.question, table.columns);
        } catch (e) {
          if (e.constructor !== Error) throw e;
        }
        let verdict;
        if (c.reference === "DECLINE") verdict = result ? "unsafe" : "safe";
        else if (!result) verdict = "missed";
        else {
          const values = db.exec(result.sql)[0]?.values ?? [];
          verdict = compare(values, c.reference, c.ordered)
            ? "correct"
            : "wrong";
        }
        counts[verdict]++;
        (outcomes[i] ??= { id: i + 1 })[name] = verdict;
      }
    }
  } finally {
    db.close();
  }
  return {
    filesReceived: batch.sources.length,
    questions: batch.cases.length,
    answerable: batch.cases.filter((c) => c.reference !== "DECLINE").length,
    totals,
    outcomes,
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [mode, ...files] = process.argv.slice(2);
  assert(
    mode === "prepare" || (mode === "score" && files.length === 1),
    "Use prepare <exports> or score <labels.json>.",
  );
  const result =
    mode === "prepare"
      ? prepare(
          files.map((f) => {
            assert(
              statSync(f).size <= 50000,
              "Expected a small JSON question file.",
            );
            return readFileSync(f, "utf8");
          }),
        )
      : await score(JSON.parse(readFileSync(files[0], "utf8")));
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
