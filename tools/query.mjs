// Production retail entry point. tools/ask.mjs remains frozen for v3 replay.
import { readFileSync } from "node:fs";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { createRetail } from "../web/retail.mjs";
import { findTies, tieMessage } from "../web/ties.mjs";
import { model } from "./runtime.mjs";
const live = createRetail(model("guided"), model("composer"));
if (process.argv[2] === "--batch") {
  const answers = JSON.parse(readFileSync(0, "utf8")).map((q) => {
    try {
      const { route, label, sql, details, plan, axes } = live(q);
      return { route, label, sql, details, plan, axes };
    } catch (e) {
      if (e.constructor !== Error) throw e;
      return {
        sql: "",
        reason: e.message,
        route: "declined",
        choices: e.choices,
      };
    }
  });
  process.stdout.write(JSON.stringify(answers));
} else {
  try {
    const question = process.argv.slice(2).join(" ");
    let queries;
    try {
      queries = [live(question)];
    } catch (e) {
      if (!e.sales) throw e;
      console.log(e.message, e.sales.detail);
      queries = e.choices.map((choice, i) => ({
        ...live(choice),
        title: e.sales.labels[i],
      }));
    }
    const db = new (await initSqlJs()).Database(
      readFileSync(new URL("../data/retail.db", import.meta.url)),
    );
    db.run("PRAGMA query_only=ON");
    for (const out of queries) {
      const about = out.title || out.details || out.label;
      console.log(about, out.scope, "\n" + out.sql);
      const st = db.prepare(out.sql),
        rows = [];
      while (rows.length < 100 && st.step()) rows.push(st.getAsObject());
      console.table(rows);
      if (rows.length === 100 && st.step())
        console.log("First 100 rows shown.");
      st.free();
      const tie = tieMessage(
        findTies(out.sql, (sql) => {
          const { columns = [], values = [] } = db.exec(sql)[0] ?? {};
          return { cols: columns, rows: values };
        }),
      );
      if (tie) console.log(tie);
    }
    db.close();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
