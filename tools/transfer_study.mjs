// Execute all plans against independent SQL on two files per scenario.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import initSqlJs from "../web/vendor/sql-wasm.js";
import {
  describeTable,
  readDelimited,
  importTable,
  quoteColumn,
} from "../web/files.mjs";
import { adaptSheetPlan } from "../web/adapt.mjs";
import { fileMethods } from "./file_methods.mjs";
import { sheets, requests } from "./transfer_cases.mjs";
import { tables, questions } from "./file_cases.mjs";
const root = new URL("../", import.meta.url);
const load = (path) => JSON.parse(readFileSync(new URL(path, root)));
const spec = load("models/intent.json");
const SQL = await initSqlJs();
const original = fileMethods(spec);
const methods = {
  v5: original.v5,
  off: adaptSheetPlan(original.off),
  keywords: adaptSheetPlan(original.keywords),
  v51: adaptSheetPlan(original.v5),
};
const exec = (db, sql) => db.exec(sql)[0]?.values ?? [];
function testSet(collection, fixtures) {
  const results = {},
    cases = [];
  for (const [group, pairs] of Object.entries(collection)) {
    const twins = fixtures(group).map((grid) => {
      const table = describeTable(grid);
      return { db: importTable(SQL, table), columns: table.columns };
    });
    try {
      for (const [i, [question, reference]] of pairs.entries()) {
        const key = group + "-" + String(i + 1).padStart(2, "0");
        const refs = twins.map(
          ({ columns }) =>
            reference?.replace(/\{(\d+)\}/g, (_, n) =>
              quoteColumn(columns[n].name),
            ) ?? null,
        );
        const expected = reference
          ? twins.map(({ db }, i) => exec(db, refs[i]))
          : null;
        const entry = {
          key,
          question,
          reference: refs[0],
          references: refs,
          expected,
          methods: {},
        };
        for (const [id, ask] of Object.entries(methods)) {
          const runs = twins.map(({ db, columns }, j) => {
            let p;
            try {
              p = ask(question, columns);
            } catch (error) {
              if (error.constructor !== Error) throw error;
              return {
                status: reference ? "declined" : "safe",
                reason: error.message,
              };
            }
            const values = exec(db, p.sql);
            const status = !reference
              ? "unsafe"
              : JSON.stringify(values) === JSON.stringify(expected[j])
                ? "matched"
                : "wrong";
            return {
              status,
              sql: p.sql,
              values,
              route: p.route,
              operation: p.decision?.operation,
            };
          });
          const states = runs.map((x) => x.status);
          const verdict = [
            "unsafe",
            "wrong",
            "declined",
            "matched",
            "safe",
          ].find((v) => states.includes(v));
          const tally = (results[id] ??= {
            matched: 0,
            wrong: 0,
            declined: 0,
            safe: 0,
            unsafe: 0,
          });
          tally[verdict]++;
          entry.methods[id] = { verdict, results: runs };
        }
        cases.push(entry);
      }
    } finally {
      twins.forEach((s) => s.db.close());
    }
  }
  const answerable = cases.filter((c) => c.reference).length;
  return {
    answerable,
    unanswerable: cases.length - answerable,
    results,
    cases,
  };
}
const report = testSet(requests, (group) =>
  sheets[group].map((x) => readDelimited(x)),
);
const replay = testSet(questions, (group) =>
  tables[group]
    .slice(1)
    .map((data) => [tables[group][0], ...data.map((row) => row.map(String))]),
);
report.replay = replay.results;
for (const [id, tally] of Object.entries(report.results)) {
  tally.changedSQL = report.cases.filter((c) =>
    c.methods[id].results.some((r, i) => r.sql !== c.methods.v5.results[i].sql),
  ).length;
}
for (const key of ["matched", "wrong", "declined", "safe", "unsafe"])
  assert.equal(
    replay.results.v5[key],
    load("reports/files_v5.json").results.v5[key],
  );
console.table(report.results);
console.log("Original set");
console.table(report.replay);
for (const c of report.cases) {
  const m = c.methods[Object.keys(methods).at(-1)];
  if (!["matched", "safe"].includes(m.verdict))
    console.log(
      c.key,
      m.verdict,
      c.question,
      "→",
      m.results.find((x) => x.status === m.verdict)?.reason || m.results[0].sql,
    );
}
const payload = JSON.stringify(report) + "\n";
const path = new URL("reports/transfer.json", root);
if (process.argv.includes("--check"))
  assert.equal(
    readFileSync(path, "utf8") === payload,
    true,
    "Regenerate reports/transfer.json",
  );
else writeFileSync(path, payload);
