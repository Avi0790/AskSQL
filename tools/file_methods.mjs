import { filePlan } from "../web/table.mjs";
import { loadNetwork } from "../web/network.mjs";
import { createSheetPlanner } from "../web/intent.mjs";
export function fileMethods(spec) {
  const predict = loadNetwork(spec);
  const labels = spec.labels[0];

  const force = (op) => ({
    probs: labels.map((label) => Number(label === op)),
  });

  // A competing hand-written classifier. It gets the same field mapping, filters,
  // compiler and refusal checks as the trained model. It may abstain.
  function keywords(words) {
    const s = words.join(" ");
    const grouped =
      /\b(?:which group|what group|group with|top group|bottom group)\b/.test(
        s,
      );
    if (
      /\b(?:different|distinct|unique|types|once|without duplicates|ignoring duplicates)\b/.test(
        s,
      )
    )
      return force("distinct");
    if (/\b(?:mean|average|averaged)\b/.test(s)) return force("average");
    if (
      /\b(?:highest|largest|most|biggest|greatest|maximum|peak|top|first|high|leads|led)\b/.test(
        s,
      )
    )
      return force(grouped ? "most" : "maximum");
    if (
      /\b(?:lowest|smallest|least|fewest|minimum|bottom|last|low|lagged|trails)\b/.test(
        s,
      )
    )
      return force(grouped ? "least" : "minimum");
    if (/\b(?:nonblank|nonempty|populated|filled|present)\b/.test(s))
      return force("count");
    if (
      /\b(?:total|sum|tally|add|combine|combined|altogether|how much|amount to|sold)\b/.test(
        s,
      ) &&
      words.includes("field")
    )
      return force("sum");
    if (
      /\b(?:rows|lines|entries|records|observations)\b/.test(s) &&
      !words.includes("field")
    )
      return force("rows");
    return force("clarify");
  }
  return {
    v4: filePlan,
    off: createSheetPlanner(spec, () => force("clarify")),
    fixed: createSheetPlanner(spec, () => force("sum")),
    least: createSheetPlanner(spec, (words) => {
      const { probs } = predict(words);
      return force(labels[probs.indexOf(Math.min(...probs))]);
    }),
    keywords: createSheetPlanner(spec, keywords),
    v5: createSheetPlanner(spec),
  };
}
