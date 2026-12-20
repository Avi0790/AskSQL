# Two-minute project walkthrough

## 1. Start with a business question

Open [index.html](../index.html) locally. The default question asks for the five highest-revenue dates for Garden products in 2024. The leading date is June 10 with $418.44 in completed sales.

Point to the generated SQL. The application joins orders, line items and products, limits the date range, filters for Garden and completed status, and ranks the daily totals. Use **CSV** to download the five displayed rows.

## 2. Change one word

Type each of these prompts. Keep the month unchanged.

| English question | Expected answer | Calculation |
| --- | --- | --- |
| Which product ranked first by units in March 2025? | Grid Notebook · 54 | Sum of quantities |
| Which product ranked first by orders in March 2025? | Cold Brew · 26 | Distinct order IDs |
| Which product ranked first by customers in March 2025? | Canvas Tote · 22 | Distinct customer IDs |

This example is built into the synthetic data. A single shopper can order multiple times and any one order can include several units. That is why the three leaders differ.

## 3. Explain the model

Choose **Monthly sales**, then expand **How the query was built**. The model predicts revenue grouped by month. The code supplies the actual category, state and date values, then runs SQLite. The heatmap shows how attention was distributed at the last input position.

Choose **Order details** to show a case where a direct selection is sufficient. The interface identifies this path and hides the attention chart.

## 4. Show a failure

Open **Evaluation** and select **Wrong rows**. Try case 015. The request asks for the number of different products sold per day. The system counts orders instead. One order may contain several products, so the difference matters.

The most informative result is 45 matches out of 60 newly written questions on both database instances. Seven queries gave wrong results and eight requests were declined. Discuss how a future version might ask for clarification when several measures are plausible. The older template checks are useful for detecting regressions.
