// AI-written development cases for moving between differently named sheets.
// The reference SQL uses {n} for the nth column, independent of question parsing.
// Each question must work on BOTH layouts and datasets. null means clarify.
export const sheets = {
  shop: [
    `Order ID,Order Date,Region,Product,Quantity,Revenue
A,2025-02-28,East,Lamp,7,90
B,2025-03-01,West,Chair,1,400
B,2025-03-01,West,Lamp,4,120
C,2025-03-09,South,Chair,2,300
D,2025-03-31,West,Desk,3,500
E,2025-04-01,East,Chair,8,1200
F,2024-03-31,East,Desk,6,520`,
    `order_id,sale_date,Territory,Item Name,Qty,Sales
01,2025-03-01,West,Desk,3,333
02,2025-03-02,South,Chair,1,20
02,2025-03-02,South,Desk,1,130
03,2025-03-28,East,Lamp,5,640
04,2025-03-31,West,Lamp,1,99
05,2025-04-01,South,Chair,4,890
06,2025-01-09,West,Chair,1,200
07,2024-03-12,West,Bag,3,10`,
  ],
  expense: [
    `Posted Date,Department,Vendor,Expense Amount,Status
2024-12-31,IT,Harbor,800,Paid
2025-01-01,IT,Oak,1000,Paid
2025-01-08,IT,Oak,20,Pending
2025-03-01,Ops,Harbor,550,Paid
2025-03-31,Ops,Oak,260,Pending
2025-04-01,IT,Harbor,3000,Paid
2025-12-31,IT,Cedar,400,Pending`,
    `posted_date,Dept,Supplier,Expenses,Status
2025-01-02,IT,Oak,150,Pending
2025-02-08,Ops,Oak,220,Paid
2025-03-15,IT,Pine,350,Paid
2025-03-31,Ops,Harbor,2000,Paid
2025-04-01,Ops,Oak,600,Pending
2025-09-30,IT,Pine,1090,Paid
2026-01-01,Ops,Cedar,1200,Paid`,
  ],
  service: [
    `Ticket ID,Created Date,Team,Priority,Status,Hours
T1,2024-02-01,Network,High,Open,7
T1,2024-02-01,Network,High,Open,4
T2,2024-02-29,Support,Low,Closed,2
T3,2024-03-01,Support,High,Closed,8
T4,2024-02-28,Apps,Low,Open,
T5,2025-02-05,Apps,High,Open,18`,
    `ticket_id,created_date,Team,Priority,Status,Hrs
A9,2024-01-31,Support,High,Closed,6
A1,2024-02-01,Apps,High,Closed,9
A2,2024-02-05,Support,High,Open,1
A3,2024-02-29,Network,High,Open,3
A3,2024-02-29,Network,High,Open,2
A4,2024-03-01,Network,Low,Closed,7
A5,2025-02-04,Support,High,Open,`,
  ],
  budget: [
    `Order Date,Ship Date,Region,Gross Sales,Net Sales
2025-01-31,2025-02-02,West,200,160
2025-02-02,2025-02-04,East,180,160
2025-03-31,2025-04-03,West,900,870`,
    `Order Date,Ship Date,Region,Gross Sales,Net Sales
2025-01-01,2025-01-05,West,105,104
2025-02-01,2025-02-05,West,250,240
2025-02-27,2025-03-01,East,500,430`,
  ],
};

export const requests = {
  shop: [
    ["Count rows", "SELECT count(*) FROM dataset"],
    [
      "How many orders were there in March 2025?",
      "SELECT count(distinct {0}) FROM dataset WHERE substr({1},1,7)='2025-03'",
    ],
    [
      "What were total sales in March 2025?",
      "SELECT sum({5}) FROM dataset WHERE substr({1},1,7)='2025-03'",
    ],
    [
      "Which region brought in the most revenue in Q1 2025?",
      "SELECT {2},sum({5}) FROM dataset WHERE substr({1},1,7) BETWEEN '2025-01' AND '2025-03' GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Total revenue by region",
      "SELECT {2},sum({5}) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "How much revenue did we generate in West in March 2025?",
      "SELECT sum({5}) FROM dataset WHERE {2}='West' AND substr({1},1,7)='2025-03'",
    ],
    [
      "Which product sold the most units?",
      "SELECT {3},sum({4}) FROM dataset GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Top 2 products by sales in March 2025",
      "SELECT {3},sum({5}) FROM dataset WHERE substr({1},1,7)='2025-03' GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 2",
    ],
    [
      "How many orders over $500?",
      "SELECT count(*) FROM (SELECT {0} FROM dataset GROUP BY 1 HAVING sum({5})>500)",
    ],
    [
      "Average sales per order",
      "SELECT avg(v) FROM (SELECT {0},sum({5}) AS v FROM dataset GROUP BY 1)",
    ],
    [
      "Sales by month in 2025",
      "SELECT substr({1},1,7),sum({5}) FROM dataset WHERE substr({1},1,4)='2025' GROUP BY 1 ORDER BY 1",
    ],
    ["How many distinct Order IDs?", "SELECT count(distinct {0}) FROM dataset"],
    ["Show orders with the highest profit", null],
    ["Sum sales in March", null],
    ["Total sales in West or East", null],
    ["Which product sold the most units excluding returns?", null],
  ],
  expense: [
    [
      "Sum expenses by department",
      "SELECT {1},sum({3}) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "How much did we spend in Q1 2025?",
      "SELECT sum({3}) FROM dataset WHERE substr({0},1,7) BETWEEN '2025-01' AND '2025-03'",
    ],
    [
      "Total spend for IT in March 2025",
      "SELECT sum({3}) FROM dataset WHERE {1}='IT' AND substr({0},1,7)='2025-03'",
    ],
    [
      "Which vendor had the highest total expenses?",
      "SELECT {2},sum({3}) FROM dataset GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Average expenses by supplier in 2025",
      "SELECT {2},avg({3}) FROM dataset WHERE substr({0},1,4)='2025' GROUP BY 1 ORDER BY 1",
    ],
    [
      "How many rows where Status = Paid?",
      "SELECT count(*) FROM dataset WHERE {4}='Paid'",
    ],
    [
      "Count rows where expenses are at least $1,000",
      "SELECT count(*) FROM dataset WHERE {3}>=1000",
    ],
    ["What is the largest expense?", "SELECT max({3}) FROM dataset"],
    [
      "Show total expenses from January 2025 to March 2025",
      "SELECT sum({3}) FROM dataset WHERE substr({0},1,7) BETWEEN '2025-01' AND '2025-03'",
    ],
    [
      "How many different vendors did we have?",
      "SELECT count(distinct {2}) FROM dataset",
    ],
    [
      "Total expenses in 2025 where status = paid and department = IT",
      "SELECT sum({3}) FROM dataset WHERE substr({0},1,4)='2025' AND {1}='IT' AND {4}='Paid'",
    ],
    [
      "Total expenses between 2025-01-01 and 2025-03-31",
      "SELECT sum({3}) FROM dataset WHERE {0} BETWEEN '2025-01-01' AND '2025-03-31'",
    ],
    ["Sum expenses where Status = Paid except IT", null],
    ["Compare spend with our target", null],
    ["Show the top department by spend after tax", null],
    ["How much did we spend on weekends?", null],
  ],
  service: [
    ["How many tickets?", "SELECT count(distinct {0}) FROM dataset"],
    [
      "How many open tickets are there?",
      "SELECT count(distinct {0}) FROM dataset WHERE {4}='Open'",
    ],
    [
      "How many high priority tickets are open?",
      "SELECT count(distinct {0}) FROM dataset WHERE {3}='High' AND {4}='Open'",
    ],
    [
      "How many tickets in February 2024?",
      "SELECT count(distinct {0}) FROM dataset WHERE substr({1},1,7)='2024-02'",
    ],
    [
      "Count tickets by team",
      "SELECT {2},count(distinct {0}) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Which team had the most tickets?",
      "SELECT {2},count(distinct {0}) FROM dataset GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Average hours by team in February 2024",
      "SELECT {2},avg({5}) FROM dataset WHERE substr({1},1,7)='2024-02' GROUP BY 1 ORDER BY 1",
    ],
    [
      "How many rows have missing hours?",
      "SELECT count(*) FROM dataset WHERE {5} IS NULL",
    ],
    [
      "Count rows where Priority = High and Status = Open",
      "SELECT count(*) FROM dataset WHERE {3}='High' AND {4}='Open'",
    ],
    [
      "Sum hours by team where priority = High",
      "SELECT {2},sum({5}) FROM dataset WHERE {3}='High' GROUP BY 1 ORDER BY 1",
    ],
    ["How many rows have we got in our file?", "SELECT count(*) FROM dataset"],
    [
      "How many teams do we have if we ignore duplicates?",
      "SELECT count(distinct {2}) FROM dataset",
    ],
    ["How many tickets were closed in February 2024?", null],
    ["What is the resolution rate by team?", null],
    ["Show the best team", null],
    ["How many tickets except reopened ones?", null],
  ],
  budget: [
    [
      "Sum net sales by region",
      "SELECT {2},sum({4}) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    ["Total gross sales", "SELECT sum({3}) FROM dataset"],
    [
      "Net sales by month of Ship Date",
      "SELECT substr({1},1,7),sum({4}) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Total net sales in February 2025 using Order Date",
      "SELECT sum({4}) FROM dataset WHERE substr({0},1,7)='2025-02'",
    ],
    ["How much sales did we generate?", null],
    ["Total net sales in February 2025", null],
    ["Which region has the most sales?", null],
    ["Total net sales where Region = West and", null],
  ],
};
