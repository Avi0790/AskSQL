# AskSQL

**[Check the March orders](https://avi0790.github.io/AskSQL/#orders)** · [Try the model](https://avi0790.github.io/AskSQL/#sample) · [See the results](https://avi0790.github.io/AskSQL/#evaluation) · [Two-minute walkthrough](docs/demo.md) · [Contribute questions](https://avi0790.github.io/AskSQL/#sheet-questions)

AskSQL answers supported questions about a CSV, TSV or Excel worksheet in the browser. It shows the calculation, the generated SQL and the rows behind the answer. A small transformer picks a calculation for conversational questions that the spreadsheet grammar cannot parse. SQLite runs the query locally. The [standalone page](index.html) works offline after download. No account, server or API key is needed.

## Start with a split order

[Open the orders example](https://avi0790.github.io/AskSQL/#orders). AskSQL runs **How many orders over $500 in March 2025?** The answer is **2**. Select **Inspect totals by ID** to check the four March orders.

| Order | March lines | Total | Over $500? |
| --- | ---: | ---: | --- |
| A-02 | $120 + $430 | $550 | Yes |
| A-03 | $500 | $500 | No |
| A-04 | $720 | $720 | Yes |
| A-05 | $350 | $350 | No |

Counting individual rows above $500 would miss A-02. AskSQL filters the lines, skips missing IDs and amounts, groups by Order ID, sums each order and rounds to cents for the threshold. The example assumes each row records a line amount. Repeating the full order amount on every line will overstate totals. **Average sales per order in March 2025** gives $530.

## What changed in v5.1

- [Column matching and date filters](web/adapt.mjs) recognize common names such as Qty and Quantity, Department and Dept, Sales and Revenue. Exact names take priority. If both Gross Sales and Net Sales could match, choose which one you mean.
- Try **Total sales by region in March 2025** or **Sum expenses in Q1 2025**. Periods use calendar dates and include the last day. When several date columns match, choose one or add **using Ship Date**. A current ticket status alone cannot tell you the date it changed.
- **How many SKUs?** counts distinct nonblank identifiers. **Count SKU** counts filled SKU cells. **Count rows** includes every matching row. Check the resolved calculation above the result to see which fields were used.
- Text that differs only in capital letters counts as one group. A file with “West” and “west” gives one West row, which matches the filter **where Region = West**. The answer says when this happens. Only the letters A to Z are matched this way.
- The v5 model weights are unchanged. This release improves the rules for interpreting spreadsheets. Some calculations, including totals per order, work with the model off.

### Eight spreadsheets, four methods

| Method | Matched out of 40 | Wrong answers | Missed by declining | Correct declines out of 16 |
| --- | ---: | ---: | ---: | ---: |
| Original v5 | 7 | 0 | 33 | 16 |
| V5.1 with model disabled | 32 | 0 | 8 | 16 |
| V5.1 with a keyword classifier | 40 | 0 | 0 | 16 |
| **V5.1 with the v5 model** | **40** | **0** | **0** | **16** |

We wrote [56 development questions and SQL references](tools/transfer_cases.mjs) with AI before changing the parser. Each runs on a pair of fictional files for orders, expenses, support or sales budgets. The pairs have different data and three pairs also use different headers. A match requires all rows in order on both files. The other 16 questions need clarification or information missing from the file. Answering one of those on either file counts as a failure.

We used these cases during development. They do not measure accuracy on unfamiliar user questions. The keyword classifier tied the transformer with the same v5.1 parser. Replaying the original v5 questions with the new parser gives 48/48 for either classifier and 12/48 with the model disabled. All three declined the 12 unsupported requests. Independent user testing is pending.

[Inspect the questions](https://avi0790.github.io/AskSQL/#evaluation) · [Comparison code](tools/transfer_study.mjs) · [Per-question results and original-set replay](reports/transfer.json)

## Try the model or open your own file

1. [Open the six-row sample](https://avi0790.github.io/AskSQL/#sample) or choose **Open file** and select a CSV, TSV or XLSX file. You can also drop a file into the query lab.
2. Ask **Which Region brought in the most Sales?** on the sample. Switch **Use file model** off and back on. Check the calculation beside the method badge, then expand **How the query was built**.
3. Click West in the file overview. Its two sales of 260 and 120 explain the 380 result. The overview always covers the entire sheet, even when the question filters rows. Change its measure or breakdown to explore the data.
4. Ask **Sum Sales**, then **By Product**, then **What about West?**. The last answer has Bench 260 and Planter 120. A follow-up can change one grouping or add a filter. The previous successful calculation stays in the current tab until the file changes.
5. Try **Tell me about Sales**. Pick a specific calculation from the clarification choices. For unfamiliar files, inspect the column types, blanks and examples before choosing a measure.

| Question | Expected result |
| --- | --- |
| Total Sales | 810 |
| Sum Sales by Region | East 280, South 150, West 380 |
| Which Region has the highest Sales? | West, 380 |
| Sum Sales where Region = East and Product = Planter | 150 |
| Average Sales by month of Order Date | January 175, February 125, March 105 |

**How the file path works.** [The importer](web/files.mjs) reads UTF-8 text or an Excel worksheet and creates a separate, read-only SQLite table in memory. [The grammar](web/table.mjs) matches your column names, aggregates, groupings, ranking requests, date periods and simple filters joined with `and`. Use backticks around column names that contain keywords. Inputs are parsed as questions. Raw SQL is never accepted as a command.

**Limits.** Use a single table with unique headers, up to 12 MiB, 100,000 data rows, 100 columns and one million cells. Excel supports visible worksheets with plain data in modern browsers. Export formulas, merged cells or unusually formatted workbooks as values first. The importer skips empty records, trims cells, treats blanks as NULL and conservatively recognizes numbers and ISO dates. Mixed columns, IDs and leading-zero codes can remain text. Verify monetary precision and date formats. File mode handles one table and one calculation at a time. Joins, general conversation and forecasting are outside its scope.

**Privacy.** The application reads files in the tab. There is no server-side processing, analytics or local storage of your table. Removing or replacing a file closes the in-memory database. Results and CSV exports show at most 100 rows. Downloaded files stay on your device. The browser tests exercise imports with networking disabled.

## Original v5 model comparison

[Training](asksql/train_intent.py) used 211 synthetic base phrases and generated 30,720 training examples, including 23,466 unique sequences. The 49,450-parameter PyTorch transformer has two causal attention layers with four heads each. The [browser runtime](web/network.mjs) loads the [saved weights](models/intent.json) and runs inference in JavaScript. Tests compare 15 probability vectors with PyTorch and check that substituting an alternative prediction changes the calculation.

[The file planner](web/intent.mjs) tries direct grammar first. On the fallback path it identifies columns, represents them with placeholders and sets aside filters. The model chooses sum, average, minimum, maximum, count, distinct count, row count, highest group total, lowest group total or clarification. The top score must reach 0.82 and beat the next score by at least 0.35. These are heuristic thresholds. Scores have not been calibrated as probabilities of correctness. Validation can reject the proposed operation. It never substitutes a different operation on that path.

[Run the comparison](tools/file_study.mjs) · [Cases and reference SQL](tools/file_cases.mjs) · [All controls](tools/file_methods.mjs) · [First run](reports/files_pilot.json) · [V5 replay](reports/files_v5.json)

| Spreadsheet method | Matched out of 48 | Wrong answers | Missed by declining | Correct declines out of 12 |
| --- | ---: | ---: | ---: | ---: |
| Original v4 grammar | 12 | 1 | 35 | 12 |
| V5 with model disabled | 12 | 0 | 36 | 12 |
| Always predict sum | 21 | 5 | 22 | 12 |
| Force least likely prediction | 12 | 5 | 31 | 12 |
| Separate keyword classifier | 46 | 0 | 2 | 12 |
| **V5 with trained model** | **46** | **0** | **2** | **12** |

Each question runs on two different tables for its domain, covering customer support, freight and marketing. Matching requires the complete ordered result from reference SQL on both tables. A declined answerable question is a miss. The other 12 questions require clarification or refusal. All v5 interventions keep the field matcher, validation, direct grammar and compiler fixed. Disabling the model forces clarification on the fallback path. Forced labels use a score of one. A competing keyword classifier selects its own operation from the same masked wording.

The first run matched 44/48 with either the transformer or keywords. Parser fixes to year filters and “filled in” improved both to 46/48 on these same questions. The trained weights stayed unchanged. The two remaining misses involve “have we got” and “if we ignore duplicates”. The keyword version emitted the same SQL or declined on all 60 cases. The author knew the training patterns and built the tests, so familiar language can overlap. These counts cannot estimate accuracy for other people, spreadsheets or phrasing. Check the SQL and source rows before relying on an answer.

## What the demo store can answer

The store contains 20,000 fictional orders, 59,702 order lines, 2,000 customers and 300 products from 2022–2025. [Retail rules](web/retail.mjs) handle explicit operations, reject unsupported conditions and check the older planner's output. The result panel explains assumptions. Verify the generated SQL before relying on an answer. Unfamiliar wording can still produce a plausible but incorrect interpretation.

| Question | Result on the included store | Meaning |
| --- | --- | --- |
| How many new customers in 2024? | 20 | First completed purchase in the available history. Signup dates are unavailable. |
| Best selling product in each category | 12 winners, including Leather Wallet in Accessories with 479 units | Rank products separately within each category. Break ties by product name. |
| How many customers in Texas who bought more than 5 items? | 135 | Sum quantities on completed orders per Texas customer, then require more than five. |
| Which product sells the most? | Lemonade, 515 units | Rank completed sales by units. River Lemonade ties at 515, and the page says so below the result. |
| Cheapest product | River Sparkling Water, $2.47 | Compare catalog prices. |
| How many orders over $500? | 2,984 | Sum each order using actual line prices, then compare with 50,000 cents. Every order status counts. |
| How many completed orders over $500? | 2,552 | The same calculation on completed orders only. |

**One rule decides which orders count.** Questions that count orders include every status: completed, pending and cancelled. Questions about sales (money, units, products, categories or buyers) use completed orders only. Words in the question win, such as “completed”, “cancelled” or “regardless of status”. The page states the rule it used below each result. The rule lives in [`web/scope.mjs`](web/scope.mjs).

Adding “per order” to the Texas customer question changes its meaning. AskSQL declines that version because its buyer threshold only covers totals across the requested period. [The regression suite](tests/test_review.py) checks ten questions against separate Python calculations over raw records on two stores and checks twenty requests that should be declined.

## Did the v3 transformer help?

The trained v3 transformer proposes a measure, grouping and sort direction. The [frozen planner](web/planner.mjs) uses keyword rules, direct lookups and a separate v2 model that can select one of 69 patterns. Replacing the v3 output changed only **one SQL query out of 260**. Both replacements corrected that case, `v3-018`. These tests provide no evidence of a benefit from the v3 predictions. The v2 fallback was held constant. Its contribution remains unmeasured.

| V3 prediction intervention | Set A | Set B | Challenge |
| --- | ---: | ---: | ---: |
| Trained predictions | 53/100 | 93/100 | 45/60 |
| Fixed revenue, month and default ordering | 53/100 | 93/100 | 46/60 |
| Least likely class for each decision | 53/100 | 93/100 | 46/60 |

[Intervention code](tools/controls.mjs) · [Paired results](reports/controls.json) · [Original model design](docs/design.md) · [Original evaluation](docs/evaluation.md)

## V4 development checks

All 260 questions were AI-written. We saw these cases while improving v4. This is a **regression report** for the retail demo. It cannot estimate performance on other people's questions or files. The six examples above and spreadsheet tests are separate checks.

| Question set | Matched both stores | Declined | Returned incorrect results |
| --- | ---: | ---: | ---: |
| Set A | 58/100 | 42 | 0 |
| Set B | 93/100 | 7 | 0 |
| Challenge | 57/60 | 3 | 0 |
| Total | **208/260** | **52** | **0** |

Every decline counts as a miss. The [evaluator](asksql/review.py) compares the complete answer with the reference on the original store and a second store with different locations, prices and transactions. It checks duplicate rows, column counts and requested ordering. The [report](reports/review.json) includes every issued query and decline. These results do not establish that the compiler always detects omitted conditions.

**Independent human testing is pending.** Use the [spreadsheet form](https://avi0790.github.io/AskSQL/#sheet-questions) to test v5.1. The separate [retail question form](https://avi0790.github.io/AskSQL/#questions) collects three questions and their intended meanings before showing the demo. It downloads a local JSON file. [The evaluation protocol](docs/human.md) describes intake, reference labeling and separate scoring of answers and appropriate refusals for 5–10 volunteers. No human results are claimed.

## The referee

[`asksql/referee`](asksql/referee) checks a SELECT against the question that produced it, whoever wrote the SQL. It parses the query, applies access rules, lists the readings that the question leaves open, runs them all and compares the rows.

```sh
python -m asksql.referee demo
python -m asksql.referee ask "Which product sells the most?"
python -m asksql.referee.bench --check
```

- **When the readings agree, it answers.** When they differ, it asks one question and shows the smallest set of rows that separates them.
- **Each answer has a receipt.** `verify` runs it again on the same data. `recheck` runs it on newer data and reports when a choice that made no difference before starts to matter.
- **SQL passes two walls.** An allowlist on the parsed tree handles columns, rows and masking. SQLite's authorizer, a read-only connection and a time limit apply again when it runs.

On 160 held-out AI-written questions, it cut wrong answers from the v2 planner from 45 to 24, and from v3 from 7 to 4. V4 had no wrong answers on these sets, so there the referee only adds cost: it asked about 22 correct answers and refused 7. It works from Python on the retail store. The web page does not use it yet. [Full results](reports/referee.json)

## Reproduce locally

Use Node.js 22+ and Python 3.11+. Only the optional training and model parity checks use PyTorch.

```sh
node tools/query.mjs "Which product sells the most?"
node --test tests/*.test.mjs
node tools/file_study.mjs --check
node tools/transfer_study.mjs --check
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest -q
python -m asksql.controls --check
python -m asksql.review --check
python -m asksql.build --check
```

[GitHub Actions](.github/workflows/checks.yml) runs these checks, the three browser tests, ruff and mypy on every pull request and on every push to `main`. The extra tools are in `requirements-dev.txt`.

To regenerate both spreadsheet reports, run `node tools/file_study.mjs` and then `node tools/transfer_study.mjs`. Run `python -m asksql.build` to rebuild the standalone page. For the store, run `python -m asksql.review` before building. The store CLI is `tools/query.mjs`. The original v3 artifacts and `tools/ask.mjs` are preserved for replay.

To retrain the spreadsheet classifier, install PyTorch in the environment above. Training was reproduced with PyTorch 2.9.1 on CPU. This writes to a separate path to preserve the shipped model.

```sh
python -m asksql.train_intent --out /tmp/intent.json
cmp /tmp/intent.json models/intent.json
```

To verify the original pilot, run these commands **in a disposable copy** of the v5 release. The patch restores the earlier planner and study code, and the run overwrites the copy’s current results.

```sh
git apply reports/pilot.patch
node tools/file_study.mjs
cmp reports/files_v5.json reports/files_pilot.json
```

For optional browser tests, install Playwright and openpyxl, then run the following commands. All three scripts take `--chromium /path/to/chromium` if you already have a browser.

```sh
python -m pip install playwright openpyxl
python -m playwright install chromium
python tools/browser_test.py
python tools/files_browser_test.py
python tools/v5_browser_test.py
```

The bundled [sql.js](https://github.com/sql-js/sql.js) 1.13.0 runtime includes its [MIT license](web/vendor/LICENSE) and [authors](web/vendor/AUTHORS). The spreadsheet and retail transformers were trained from scratch in PyTorch. The application, models, tests and documentation were developed with AI assistance.
