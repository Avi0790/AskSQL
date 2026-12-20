# How AskSQL v3 was evaluated

> **Archived v3 documentation.** See [the current compiler and model comparison](../README.md) for v4. The v3 model intervention changed one of 260 queries and showed no measurable benefit from its predictions.

**The main result is 45 out of 60.** The new test contains AI-written questions created after locking the model, parser, compiler, data and evaluator. The author knew the project's design. These are targeted tests for one schema. Independent human testing remains open.

## New questions

| Group | V2 guided | V3 hybrid |
| --- | ---: | ---: |
| Six combinations excluded from the new model's labeled training | 0/24 | 18/24 |
| Four earlier task families in different wording | 0/12 | 12/12 |
| Other retail questions | 6/12 | 9/12 |
| Stretch questions | 0/12 | 6/12 |
| **Total** | **6/60** | **45/60** |

The six pairs are units by city, orders by category, customers by month, products by date, products by state and orders by year. Development probes used similar concepts. The combined application can apply rules and use v2. This score cannot isolate the new network's contribution. None of the 60 full questions repeated an earlier question after case and punctuation normalization.

V3 used the composer and SQL builder on 40 requests and succeeded on 35. Direct field selection answered all six of its requests. Four of the six delegated to v2 succeeded. Eight requests were declined. All 52 issued queries executed. Seven returned incorrect results. Both errors and declines count against the score.

**Example failure.** Case 015 requests a daily product count for completed Garden orders. V3 counts orders, losing the distinction between multiple products in one basket. Case 049 asks for a cancellation percentage. V3 declines that calculation. The full [questions and reference SQL](../data/challenge.json) and [predictions](../reports/challenge.json) are included.

## Scoring

The [evaluator](../asksql/evaluate.py) sends only the English questions to the Node process. It executes the reference and predicted queries using Python SQLite. It compares the column count, values, duplicates and the row sequence when the reference requests ordering. Column names may differ. Preview tables do not determine correctness.

The second store uses a different random seed, a reshuffle of customer locations, changed product prices and regenerated orders. Product names, customer names, IDs and schema stay consistent. A first-store miss fails the test immediately. A first-store match must also work on the second. Even agreement on two instances cannot prove a query is correct for all data.

## Replays used during development

| Older set | V2 | V3 | Protocol |
| --- | ---: | ---: | --- |
| [AI set A](../reports/previous.json) | 38/100 | 53/100 | Two stores |
| [AI set B](../reports/fresh.json) | 67/100 | 93/100 | Two stores |
| [Different wording](../reports/test_wording.json) | 7,332/7,481 | 7,481/7,481 | Original store |
| [Four SQL structures](../reports/test_structure.json) | 0/5,095 | 5,095/5,095 | Original store |

The older sets informed the design. In particular, the application now supports the four previously missing families of order details, daily revenue rankings, monthly sales with a state and category, and customer order counts with a minimum threshold. The 5,095 examples are variations on those families. They are regression checks. The same caution applies to the 7,481 wording examples.

The filenames `previous` and `fresh` retain the names from v2. Both predate v3. The newly written set for this release is called `challenge`. The three AI sets and the template tests serve different purposes, so their scores are reported separately.
