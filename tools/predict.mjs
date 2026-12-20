import { readFileSync } from "node:fs";
import { predict, baseline } from "./runtime.mjs";
const questions = JSON.parse(readFileSync(0, "utf8"));
const ask = process.argv.includes("--baseline") ? baseline : predict;
const answer = questions.map((q) => {
  try {
    const { sql, label, route, plan, axes } = ask(q);
    return { sql, label, route: route ?? "guided", plan, axes };
  } catch (e) {
    if (e.constructor !== Error) throw e;
    return { sql: "", reason: e.message, route: "declined" };
  }
});
process.stdout.write(JSON.stringify(answer));
