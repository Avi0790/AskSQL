import { loadGuided } from "../web/grounding.mjs";
import { loadNetwork } from "../web/network.mjs";
import { readFileSync } from "node:fs";
const file = (k) =>
  JSON.parse(
    readFileSync(new URL("../models/" + k + ".json", import.meta.url), "utf8"),
  );
const { parse } = loadGuided(file("guided")),
  composer = file("composer"),
  infer = loadNetwork(composer);
const training = file("training");
let max = 0;
training.test_inputs.forEach((words, i) => {
  infer(words).heads.forEach((z, j) =>
    z.forEach(
      (p, k) =>
        (max = Math.max(max, Math.abs(training.predictions[j][i][k] - p))),
    ),
  );
});
if (max > 1e-4)
  throw Error("Forward pass failed. Max probability error " + max);
console.log("Max. probability difference from PyTorch", max);
for (const q of process.argv.slice(2)) {
  const { words } = parse(q);
  const out = infer(words);
  console.log(
    words.join(" "),
    out.heads
      .map(
        (v, i) =>
          composer.labels[i][v.indexOf(Math.max(...v))] +
          " " +
          Math.max(...v).toFixed(2),
      )
      .join(" | "),
  );
}
