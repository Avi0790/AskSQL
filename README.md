# AskSQL

**[Open AskSQL](https://avi0790.github.io/AskSQL/)** · [Two-minute walkthrough](docs/demo.md) · [Check the evidence](https://avi0790.github.io/AskSQL/#evaluation) · [Contribute questions](https://avi0790.github.io/AskSQL/#questions)

AskSQL is a **rule-based SQL compiler** with two experimental language models for a fictional retail store. Ask a supported question about a spreadsheet or the store, see the exact SQL and check the result. Queries run locally in SQLite. The [standalone page](index.html) works offline after download. No account, server or API key is needed.

## Try a file

1. Select **Get sample CSV**, then **Open file**. You can also drop your own CSV, TSV or XLSX file onto the query lab.
2. Inspect the first rows and the column details. Check types, blanks and examples. The calculation controls and suggested questions adapt to the current columns.
3. Try these questions using the sample. Change a filter and check how the SQL and rows change.

| Question | Expected result |
| --- | --- |
| Total Sales | 810 |
| Sum Sales by Region | East 280, South 150, West 380 |
| Which Region has the highest Sales? | West, 380 |
| Sum Sales where Region = East and Product = Planter | 150 |
| Average Sales by month of Order Date | January 175, February 125, March 105 |

**How the file path works.** [The importer](web/files.mjs) reads UTF-8 text or an Excel worksheet and creates a separate, read-only SQLite table in memory. [The grammar](web/table.mjs) matches your column names, aggregates, groupings, ranking requests, date periods and simple filters joined with `and`. Use backticks around column names that contain keywords. Inputs are parsed as questions. Raw SQL is never accepted as a command.

**Limits.** Use a single table with unique headers, up to 12 MiB, 100,000 data rows, 100 columns and one million cells. Excel supports visible worksheets with plain data in modern browsers. Export formulas, merged cells or unusually formatted workbooks as values first. The importer skips empty records, trims cells, treats blanks as NULL and conservatively recognizes numbers and ISO dates. Mixed columns, IDs and leading-zero codes can remain text. Verify monetary precision and date formats. File mode has no joins, general chat, model inference or forecasting.

**Privacy.** The application reads files in the tab. There is no server-side processing, analytics or local storage of your table. Removing or replacing a file closes the in-memory database. Results and CSV exports show at most 100 rows. Downloaded files stay on your device. The browser tests exercise imports with networking disabled.

## What the demo store can answer

The store contains 20,000 fictional orders, 59,702 order lines, 2,000 customers and 300 products from 2022–2025. [Retail rules](web/retail.mjs) handle explicit operations, reject unsupported conditions and check the older planner's output. The result panel explains assumptions. Verify the generated SQL before relying on an answer. Unfamiliar wording can still produce a plausible but incorrect interpretation.

| Question | Result on the included store | Meaning |
| --- | --- | --- |
| How many new customers in 2024? | 20 | First completed purchase in the available history. Signup dates are unavailable. |
| Best selling product in each category | 12 winners, including Leather Wallet in Accessories with 479 units | Rank products separately within each category. Break ties by product name. |
| How many customers in Texas who bought more than 5 items? | 135 | Sum quantities on completed orders per Texas customer, then require more than five. |
| Which product sells the most? | Lemonade, 515 units | Rank completed sales by units. |
| Cheapest product | River Sparkling Water, $2.47 | Compare catalog prices. |
| How many orders over $500? | 2,552 | Sum each completed basket using actual line prices, then compare with 50,000 cents. |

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

**Independent human testing is pending.** The [question form](https://avi0790.github.io/AskSQL/#questions) collects three questions and their intended meanings before showing the demo. It downloads a local JSON file. [The evaluation protocol](docs/human.md) describes intake, reference labeling and separate scoring of answers and appropriate refusals for 5–10 volunteers. No human results are claimed.

## Reproduce locally

Use Node.js 22+ and Python 3.11+. Only the optional training and model parity checks use PyTorch.

```sh
node tools/query.mjs "Which product sells the most?"
node --test tests/*.test.mjs
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest -q
python -m asksql.controls --check
python -m asksql.review --check
python -m asksql.build --check
```

To rebuild after changing the compiler, run `python -m asksql.review` followed by `python -m asksql.build`. The original v3 artifacts and `tools/ask.mjs` are preserved for replay. The current entry point is `tools/query.mjs`.

For optional browser tests, install Playwright and openpyxl, then run the following commands. Both scripts take `--chromium /path/to/chromium` if you already have a browser.

```sh
python -m pip install playwright openpyxl
python -m playwright install chromium
python tools/browser_test.py
python tools/files_browser_test.py
```

The bundled [sql.js](https://github.com/sql-js/sql.js) 1.13.0 runtime includes its [MIT license](web/vendor/LICENSE) and [authors](web/vendor/AUTHORS). The two experimental transformers were trained from scratch in PyTorch. The application, models, tests and documentation were developed with AI assistance.
