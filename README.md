# AskSQL

Ask a question about a fictional store, see the SQL behind the answer, and check the result against the underlying data. AskSQL runs offline in one HTML file. The two small transformers were trained from scratch in PyTorch. A JavaScript inference engine and SQLite run locally in the browser.

**[Open the demo file](index.html)** · [How it works](docs/design.md) · [Evaluation](docs/evaluation.md) · [Two-minute walkthrough](docs/demo.md)

On GitHub, download the raw `index.html` file and open it in a current browser with JavaScript and WebAssembly enabled. No API key, Python environment, server or account is required for the demo.

## Try it

> What were the top 5 dates for Garden revenue in 2024?

| Date | Revenue |
| --- | ---: |
| June 10 | $418.44 |
| September 29 | $388.08 |
| August 28 | $340.90 |
| November 22 | $316.45 |
| February 7 | $313.71 |

The query multiplies the actual unit price by the quantity for each line on a completed order, sums by date, then sorts the totals. Change **Garden** to **Audio**, or change **revenue** to **units**. Inspect the new SQL and export the displayed rows as CSV.

## Why I built it

Questions about products, orders and shoppers can sound alike and need very different SQL. A single purchase may contain ten units and involve one customer. AskSQL makes those distinctions visible by showing both the selected operation and the rows it returned.

- **Query lab** runs a new query on 20,000 synthetic orders and 59,702 order lines. The database also contains 2,000 customers and 300 products.
- **How the query was built** shows the recognized filters, the model's proposal, the decision used in SQL and, where applicable, attention from four heads.
- **Evaluation** lets you inspect 260 AI-written questions. Select a wrong result, compare the SQL with its reference and retry the question in the lab.

## What changed in v3

V2 chose among 69 fixed SQL patterns. V3 adds an 89,490-parameter transformer that separately predicts the measure, grouping and sort order. Typed filters and rules constrain the query builder. The application also uses direct field selection and the original v2 model. [See the code path](web/planner.mjs).

| Study | V2 | V3 |
| --- | ---: | ---: |
| **60 questions written after the v3 freeze** | **6/60** | **45/60** |
| Earlier AI set A | 38/100 | 53/100 |
| Earlier AI set B | 67/100 | 93/100 |

A correct answer had to match the full result on two versions of the database. On the 60-question check, v3 returned seven incorrect answers and declined eight. All 15 counted as misses. This measures the combined application on one retail schema. The questions were written by AI with knowledge of the design. Independent human validation remains open.

The application also passed all 12,576 older template-based regression cases after development targeted those gaps. [Read how the questions, scoring and limitations differ](docs/evaluation.md).

## Run locally

The standalone page is self-contained. The command line uses Node.js 22 or later and the bundled SQLite runtime. It does not require an npm installation.

```bash
node tools/ask.mjs "Which product ranked first by customers in March 2025?"
node --test tests/compiler.test.mjs
node tools/probe.mjs
```

Use Python 3.12 and Node.js for the release checks. From the extracted project directory run the following.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m asksql.build --check
python -m pytest -q
python -m asksql.evaluate --check
```

On Windows, use `py -3.12 -m venv .venv` and `.venv\Scripts\python.exe` for the Python commands. The training-only test skips if PyTorch is absent. [Training, browser tests and offline rebuild instructions](docs/design.md) cover the optional dependencies.

## Source map

| Location | Purpose |
| --- | --- |
| [asksql/train.py](asksql/train.py) | Generates abstract examples, trains the new transformer and exports weights |
| [web/network.mjs](web/network.mjs) | Computes the transformer forward pass for both networks |
| [web/grounding.mjs](web/grounding.mjs) | Extracts typed values and runs the v2 comparison |
| [web/compiler.mjs](web/compiler.mjs) | Assembles a bounded set of SQL operations |
| [asksql/evaluate.py](asksql/evaluate.py) | Compares complete SQLite results against references |
| [data/schema.sql](data/schema.sql) | Defines the four retail tables and indexes |
| [tools/browser_test.py](tools/browser_test.py) | Tests the offline interface and checks all 260 saved predictions |

### Scope and credits

Use the included synthetic database. Inspect the generated SQL before relying on an answer. Percentages, exclusions, comparisons across periods and multi-condition customer histories remain difficult. The demo displays and exports up to 100 rows. Evaluation uses the complete result, with an explicit upper bound of 60,000 rows.

The bundled [sql.js](https://github.com/sql-js/sql.js) 1.13.0 runtime includes its [MIT license](web/vendor/LICENSE) and [authors](web/vendor/AUTHORS). The exercise, models and evaluation were developed with AI assistance.
