import { readFileSync } from "node:fs";
import { createEngine } from "../web/planner.mjs";
export const model = (name) =>
  JSON.parse(
    readFileSync(
      new URL("../models/" + name + ".json", import.meta.url),
      "utf8",
    ),
  );
export const { predict, baseline } = createEngine(
  model("guided"),
  model("composer"),
);
