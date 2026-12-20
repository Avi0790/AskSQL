# From a question to rows

> **Archived v3 documentation.** See [the current compiler and model comparison](../README.md) for v4. The v3 model intervention changed one of 260 queries and showed no measurable benefit from its predictions.

## A worked example

Consider “Show monthly sales for Audio in Indiana in 2024.” The first two rows in the demo are January with $824.90 and February with $2,733.09.

1. The [parser](../web/grounding.mjs) recognizes the category, state and calendar period. It stores Audio, IN, January 1 of 2024 and January 1 of 2025. The end date is exclusive. A placeholder represents each recognized concept in the input.
2. The [transformer](../web/network.mjs) reads normalized tokens and positions. A causal mask lets the final separator attend to every earlier token. Three output distributions predict a measure, a dimension to group by and a sort direction.
3. The [planner](../web/planner.mjs) checks the proposal against the requested fields and filters. Some explicit instructions override the prediction. The [compiler](../web/compiler.mjs) chooses columns and joins from a fixed vocabulary. Revenue requires line items, the category requires products, and the geographic filter requires customers. The code uses the actual price paid in cents, so sales include discounts.
4. SQLite executes the resulting SELECT against an in-memory copy of the fictional store. Attention displays use the four heads at the final position in the last layer. The chart shows where attention went. It cannot establish which words caused the answer.

The same JavaScript runs in the browser, the command line and evaluation. Direct field lookups such as fetching the date and status of order 902 use deterministic code. When the composer has no applicable operation, the system can use the earlier guided model and its 69 parameterized patterns. Unsupported or ambiguous requests sometimes produce an incorrect query and sometimes return an explanation without executing SQL.

## Training the v3 transformer

[The training script](../asksql/train.py) generates 83,200 sampled examples from short phrases with symbolic values. These are training draws, and a phrase may recur. The script reads no reference questions or database results. It excludes six labeled measure and grouping pairs. On about 34% of the lessons, it hides one concept and omits that prediction from the loss to reduce reliance on common word pairings.

The model has 89,490 parameters, two blocks, four attention heads, a width of 64 and a feed-forward width of 160. It trained for 1,300 steps of 64 examples with AdamW and seed 4377. The [training record](../models/training.json) includes validation counts and a small set of reference probabilities. The earlier model in [guided.json](../models/guided.json) is a frozen dependency from v2. Its original 369,189-parameter checkpoint was trained separately on SQL and pattern selection. This release includes the inference weights that it needs. Training here regenerates the v3 composer only.

## Reproduce the checks

The [README](../README.md) covers basic setup. With Python 3.12 and Node.js 22 or newer, the full comparison can be run locally. The browser test additionally needs Playwright and an installed Chromium build.

```bash
python -m pip install -r requirements-training.txt
python -m asksql.train --out experiment
python -m pytest -q
node --test tests/compiler.test.mjs
node tools/probe.mjs
python -m asksql.evaluate --check
python -m asksql.build --check
```

A second CPU run in the release environment reproduced both v3 JSON artifacts byte for byte. Hardware and library differences can change floating-point training. The probe compares JavaScript probabilities with saved PyTorch outputs on 12 inputs, using a tolerance of 0.0001. It does not retrain either model.

```bash
python -m pip install playwright
python -m playwright install chromium
python tools/browser_test.py
```

The browser test uses a network-disabled context. It checks the six examples, refusals, CSV download, evaluation filters, screen widths from 320 to 1,330 pixels and all 260 saved queries and result previews. Use `--chromium PATH` to supply an existing executable.

## Rebuilding and modifying

Run `python -m asksql.build` to regenerate the standalone file. It embeds the store, both networks, the JavaScript modules, the comparison reports and sql.js. No runtime calls to external services are needed.

[The model manifest](../reports/frozen.json) records the evaluated files. Changes to those files invalidate the frozen comparison. Run new experiments in a separate directory and write a separate manifest and evaluation. Keep the original reports intact when comparing models.
