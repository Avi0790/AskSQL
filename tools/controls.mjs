// Perturb only the composer's last affine layer. Keep its encoder, the parser,
// the SQL compiler and the separate v2 fallback identical for every condition.
import { createEngine } from "../web/planner.mjs";
import { model } from "./runtime.mjs";
import { readFileSync } from "node:fs";

function controller(mode) {
  const composer = model("composer");
  if (mode !== "trained") {
    if (!["fixed", "least"].includes(mode)) throw Error("Unknown control");
    for (const key of ["choose.weight", "choose.bias"]) {
      const buf = Buffer.from(composer.weights[key], "base64");
      for (let i = 0; i < buf.length; i += 4)
        buf.writeFloatLE(mode === "fixed" ? 0 : -buf.readFloatLE(i), i);
      composer.weights[key] = buf.toString("base64");
    }
  }
  return createEngine(model("guided"), composer).predict;
}

const questions = JSON.parse(readFileSync(0, "utf8"));
const out = {};
for (const mode of ["trained", "fixed", "least"]) {
  const predict = controller(mode);
  out[mode] = questions.map((question) => {
    try {
      const { sql, route, axes } = predict(question);
      return { sql, route, axes };
    } catch (e) {
      if (e.constructor !== Error) throw e;
      return { sql: "", route: "declined", reason: e.message };
    }
  });
}
process.stdout.write(JSON.stringify(out));
