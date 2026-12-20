// Production retail entry point. tools/ask.mjs remains frozen for v3 replay.
import { readFileSync } from "node:fs";
import initSqlJs from "../web/vendor/sql-wasm.js";
import { createRetail } from "../web/retail.mjs";
import { model } from "./runtime.mjs";
const live = createRetail(model("guided"), model("composer"));
if (process.argv[2] === "--batch") {
  const answers = JSON.parse(readFileSync(0, "utf8")).map((q) => {
    try {
      const { route, label, sql, details, plan, axes } = live(q);
      return { route, label, sql, details, plan, axes };
    } catch (e) {
      if (e.constructor !== Error) throw e;
      return { sql: "", reason: e.message, route: "declined" };
    }
  });
  process.stdout.write(JSON.stringify(answers));
} else {
  try {
    const out = live(process.argv.slice(2).join(" "));
    const db = new (await initSqlJs()).Database(
      readFileSync(new URL("../data/retail.db", import.meta.url)),
    );
    db.run("PRAGMA query_only=ON");
    console.log(out.details || out.label, "\n" + out.sql);
    const st = db.prepare(out.sql),
      rows = [];
    while (rows.length < 100 && st.step()) rows.push(st.getAsObject());
    console.table(rows);
    if (rows.length === 100 && st.step()) console.log("First 100 rows shown.");
    st.free();
    db.close();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
