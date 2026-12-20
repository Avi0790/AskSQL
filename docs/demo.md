# A two-minute walkthrough

Use the [live page](https://avi0790.github.io/AskSQL/) and the included fictional sample. Hide personal tabs, downloads and notifications before recording.

## 0:00–0:25 · Show the problem

A manager wants to know which region generated the most sales. Open **Get sample CSV**, then **Open file**. Show the six rows and expand the column details. The spreadsheet stays in the browser.

## 0:25–0:55 · Verify a calculation

Ask “Which Region has the highest Sales?” West leads with 380. Its two sales were 260 and 120. Point out `SUM`, `GROUP BY` and the descending sort. Change the question to “Sum Sales where Region = East and Product = Planter”. The result is 150 from 90 plus 60.

## 0:55–1:25 · Show a boundary

Select **Remove file**. Ask “How many customers in Texas who bought more than 5 items?” The demo counts 135, using quantities across completed purchases. Point to the state filter and the threshold after grouping. Add “per order”. The program declines because this requires a different calculation.

## 1:25–2:00 · Explain the experiment

Open **Evaluation**. The store includes an experimental transformer trained to predict three parts of a query. Replacing its predictions changed one query across 260 AI-written tests and improved that result. This finding motivated the emphasis on explicit rules, inspectable SQL and checks for dropped conditions. The new version matches 208 known questions on both stores and declines 52. File queries use column-aware rules. Independent user testing is still pending.

Avoid claims about time savings, unseen-user accuracy or the transformer improving results. The evidence here covers synthetic data and development checks.
