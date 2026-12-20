// Use the shipped JS inference path and read-only sql.js, including all safety checks.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { describeTable, importTable } from "../web/files.mjs";
import { fileMethods } from "./file_methods.mjs";
import { questions, tables } from "./file_cases.mjs";
const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const spec = JSON.parse(read("models/intent.json"));
const SQL = await initSqlJs();
const methods = fileMethods(spec);
const files = [
  "models/intent.json",
  "asksql/train_intent.py",
  "web/network.mjs",
  "web/files.mjs",
  "web/table.mjs",
  "web/intent.mjs",
  "tools/file_cases.mjs",
  "tools/file_methods.mjs",
  "tools/file_study.mjs",
];
const report = {
  files: Object.fromEntries(
    files.map((f) => [f, createHash("sha256").update(read(f)).digest("hex")]),
  ),
  results: {},
  cases: [],
};
const exec = (db, sql) => db.exec(sql)[0]?.values ?? [];
for (const [domain, rows] of Object.entries(questions)) {
  const [header, ...twins] = tables[domain];
  const tables2 = twins.map((data) => {
    const source = describeTable([
      header,
      ...data.map((row) => row.map(String)),
    ]);
    return { db: importTable(SQL, source), columns: source.columns };
  });
  for (const [i, [question, ref]] of rows.entries()) {
    const key = domain + "-" + String(i + 1).padStart(2, "0");
    const refs = ref ? tables2.map((t) => exec(t.db, ref)) : null;
    const row = { key, question, reference: ref, expected: refs, methods: {} };
    for (const [name, plan] of Object.entries(methods)) {
      const results = tables2.map(({ db, columns }, j) => {
        let p;
        try {
          p = plan(question, columns);
        } catch (e) {
          if (e.constructor !== Error) throw e;
          return { status: ref ? "declined" : "safe", reason: e.message };
        }
        const values = exec(db, p.sql);
        return {
          status: !ref
            ? "unsafe"
            : JSON.stringify(values) === JSON.stringify(refs[j])
              ? "matched"
              : "wrong",
          sql: p.sql,
          route: p.route,
          operation: p.decision?.operation,
          values,
        };
      });
      const pair = results.map((r) => r.status);
      const verdict = pair.includes("unsafe")
        ? "unsafe"
        : pair.includes("wrong")
          ? "wrong"
          : pair.includes("declined")
            ? "declined"
            : pair[0];
      const summary = (report.results[name] ??= {
        matched: 0,
        declined: 0,
        wrong: 0,
        safe: 0,
        unsafe: 0,
      });
      summary[verdict]++;
      row.methods[name] = { verdict, results };
    }
    report.cases.push(row);
  }
  tables2.forEach((t) => t.db.close());
}
for (const [method, summary] of Object.entries(report.results)) {
  const changed = report.cases.filter((c) =>
    c.methods[method].results.some(
      (r, i) => r.sql !== c.methods.v5.results[i].sql,
    ),
  );
  summary.changedSQL = changed.length;
}
report.answerable = report.cases.filter((c) => c.reference).length;
report.unanswerable = report.cases.length - report.answerable;
report.incremental = report.cases
  .filter(
    (c) =>
      c.methods.v5.verdict === "matched" && c.methods.off.verdict !== "matched",
  )
  .map((c) => c.key);
report.lost = report.cases
  .filter(
    (c) =>
      c.methods.v4.verdict === "matched" && c.methods.v5.verdict !== "matched",
  )
  .map((c) => c.key);
const payload = JSON.stringify(report) + "\n";
console.table(report.results);
for (const row of report.cases)
  if (!["safe", "matched"].includes(row.methods.v5.verdict))
    console.log(
      row.key,
      row.methods.v5.verdict,
      row.question,
      row.methods.v5.results[0].sql || row.methods.v5.results[0].reason,
    );
if (process.argv.includes("--check"))
  assert.ok(
    read("reports/files_v5.json").toString() === payload,
    "File evaluation changed",
  );
else writeFileSync(new URL("reports/files_v5.json", root), payload);
