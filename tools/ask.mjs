import initSqlJs from "../web/vendor/sql-wasm.js";
import { readFileSync } from "node:fs";
import { predict } from "./runtime.mjs";
try {
  const question = process.argv.slice(2).join(" ");
  const { label, sql, route } = predict(question);
  const read = (name) => readFileSync(new URL("../" + name, import.meta.url));
  const SQL = await initSqlJs({ wasmBinary: read("web/vendor/sql-wasm.wasm") });
  const db = new SQL.Database(read("data/retail.db"));
  db.run("PRAGMA query_only=ON");
  console.log(route + " · " + label + "\n" + sql);
  const stmt = db.prepare(sql),
    out = [];
  while (out.length < 100 && stmt.step()) out.push(stmt.getAsObject());
  console.table(out);
  if (out.length === 100 && stmt.step())
    console.log("Showing the first 100 rows.");
  stmt.free();
  db.close();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
