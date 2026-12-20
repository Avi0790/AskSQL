// AI-authored examples for three fictional datasets. Each answerable question
// has an independent SQLite reference. null means the tool should ask or decline.
// Table twins have different winners, distributions, missing values and dates.
export const tables = {
  support: [
    ["Team", "Tickets", "Minutes", "Agent", "Logged"],
    [
      ["Red", 7, 60, "Robin", "2024-01-04"],
      ["Blue", 6, 30, "Sam", "2024-01-18"],
      ["Blue", 3, 15, "Riley", "2024-04-03"],
      ["Red", 1, 18, "Robin", "2025-04-05"],
      ["Gold", 5, 42, "Alex", "2025-02-10"],
      ["Blue", 8, "", "Sam", "2025-02-20"],
      ["Gold", 2, 6, "", "2025-03-10"],
    ],
    [
      ["Blue", 4, 19, "Max", "2025-03-30"],
      ["Gold", 11, 13, "Nico", "2024-02-13"],
      ["Gold", 13, 9, "Max", "2025-02-11"],
      ["Red", 6, 35, "Mo", "2024-02-27"],
      ["Red", 2, 0, "Mo", "2024-04-01"],
      ["Blue", 7, 14, "Ira", "2025-02-14"],
      ["Gold", 7, "", "Max", "2025-03-26"],
      ["Red", 1, 7, "Mo", "2024-02-04"],
    ],
  ],
  freight: [
    ["Courier", "Parcels", "Fee", "Depot", "Ship Date"],
    [
      ["Air", 5, 11, "North", "2025-03-04"],
      ["Ground", 9, 24.5, "East", "2025-03-08"],
      ["Rail", 15, 21, "East", "2024-08-03"],
      ["Air", 7, 9, "East", "2025-01-09"],
      ["Rail", 2, 6.25, "South", "2025-01-17"],
      ["Ground", 4, 5.5, "North", "2024-08-03"],
    ],
    [
      ["Ground", 1, 10, "West", "2025-01-11"],
      ["Air", 21, 32, "East", "2025-02-01"],
      ["Air", 13, 18, "West", "2024-11-14"],
      ["Rail", 4, 8, "South", "2025-03-19"],
      ["Ground", 0, "", "East", "2024-04-13"],
      ["Rail", 5, 13, "East", "2025-03-04"],
      ["Air", 2, 11, "North", "2024-01-01"],
    ],
  ],
  marketing: [
    ["Channel", "Spend", "Clicks", "Campaign", "Run Date"],
    [
      ["Web", 72, 190, "Winter", "2024-01-02"],
      ["Web", 61, 232, "Winter", "2024-01-07"],
      ["Print", 105, 0, "Spring", "2024-03-10"],
      ["Email", 34, 141, "Winter", "2024-02-26"],
      ["Email", 20, 63, "Spring", "2025-03-13"],
      ["Web", 19, 72, "", "2025-03-28"],
    ],
    [
      ["Email", 133, 520, "Sale", "2025-01-01"],
      ["Print", 26, 0, "Spring", "2025-03-26"],
      ["Web", 46, 130, "Fall", "2025-09-02"],
      ["Print", 40, 0, "Spring", "2024-04-01"],
      ["Web", 8, 12, "Spring", "2024-02-11"],
      ["Email", 71, 421, "Fall", "2024-11-04"],
      ["Email", 27, 98, "Spring", "2024-12-23"],
    ],
  ],
};
export const questions = {
  support: [
    [
      "Sum Tickets by Team",
      "SELECT Team,SUM(Tickets) FROM dataset GROUP BY Team ORDER BY Team",
    ],
    [
      "Count rows where Tickets > 5",
      "SELECT COUNT(*) FROM dataset WHERE Tickets>5",
    ],
    [
      "Average Minutes by month of Logged",
      "SELECT substr(Logged,1,7),AVG(Minutes) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Top 2 Teams by Tickets",
      "SELECT Team,SUM(Tickets) FROM dataset GROUP BY Team ORDER BY 2 DESC,1 LIMIT 2",
    ],
    [
      "What do the Tickets add up to overall?",
      "SELECT SUM(Tickets) FROM dataset",
    ],
    [
      "Add all the Minutes together for each Team.",
      "SELECT Team,SUM(Minutes) FROM dataset GROUP BY Team ORDER BY Team",
    ],
    [
      "On average how many Minutes are there per row?",
      "SELECT AVG(Minutes) FROM dataset",
    ],
    [
      "Which Team brought in the most Tickets in 2024?",
      "SELECT Team,SUM(Tickets) FROM dataset WHERE Logged LIKE '2024-%' GROUP BY Team ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Which Team was last for Tickets overall?",
      "SELECT Team,SUM(Tickets) FROM dataset GROUP BY Team ORDER BY 2,1 LIMIT 1",
    ],
    [
      "What was the smallest value recorded in Minutes?",
      "SELECT MIN(Minutes) FROM dataset",
    ],
    [
      "Show me the highest Minutes for each Team",
      "SELECT Team,MAX(Minutes) FROM dataset GROUP BY Team ORDER BY 1",
    ],
    [
      "How many different Agents appear for each Team?",
      "SELECT Team,COUNT(DISTINCT Agent) FROM dataset GROUP BY Team ORDER BY Team",
    ],
    [
      "How many entries have Minutes filled in?",
      "SELECT COUNT(Minutes) FROM dataset",
    ],
    [
      "How many records have we got in our file?",
      "SELECT COUNT(*) FROM dataset",
    ],
    [
      "I need the mean for Minutes where Team = Red",
      "SELECT AVG(Minutes) FROM dataset WHERE Team='Red'",
    ],
    [
      "How much did Tickets amount to by year?",
      "SELECT substr(Logged,1,4),SUM(Tickets) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    ["What is a normal number of Tickets?", null],
    ["Tell me the cause of the highest Minutes", null],
    ["Show the difference between Tickets and Minutes by Team", null],
    ["How many Tickets did we get except on weekends?", null],
  ],
  freight: [
    ["Maximum Fee", "SELECT MAX(Fee) FROM dataset"],
    [
      "How many rows where Depot = East?",
      "SELECT COUNT(*) FROM dataset WHERE Depot='East'",
    ],
    [
      "Which Courier had the most Parcels?",
      "SELECT Courier,SUM(Parcels) FROM dataset GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Count distinct Courier by Depot",
      "SELECT Depot,COUNT(DISTINCT Courier) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "How much Fee did we get across all records?",
      "SELECT SUM(Fee) FROM dataset",
    ],
    [
      "In total how many Parcels did we have by Courier?",
      "SELECT Courier,SUM(Parcels) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "For each Depot what did Fee average out to?",
      "SELECT Depot,AVG(Fee) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Which Depot contributed the most Parcels where Fee > 10?",
      "SELECT Depot,SUM(Parcels) FROM dataset WHERE Fee>10 GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Which Courier brought in the lowest combined Fee?",
      "SELECT Courier,SUM(Fee) FROM dataset GROUP BY 1 ORDER BY 2,1 LIMIT 1",
    ],
    [
      "Give me the low point of Fee for each Depot",
      "SELECT Depot,MIN(Fee) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "How high did Parcels go in 2025?",
      "SELECT MAX(Parcels) FROM dataset WHERE \"Ship Date\" LIKE '2025-%'",
    ],
    [
      "Please count the different Couriers in this sheet",
      "SELECT COUNT(DISTINCT Courier) FROM dataset",
    ],
    [
      "Count the nonempty Fee cells by Courier",
      "SELECT Courier,COUNT(Fee) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "How many lines does this file have overall?",
      "SELECT COUNT(*) FROM dataset",
    ],
    [
      "What is our mean Fee where Parcels >= 5 and Depot = East?",
      "SELECT AVG(Fee) FROM dataset WHERE Parcels>=5 AND Depot='East'",
    ],
    [
      "Can you add up Parcels broken down by Depot?",
      "SELECT Depot,SUM(Parcels) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    ["Which Courier was best?", null],
    ["Add up Parcels excluding Air and Rail", null],
    ["What is the average Fee where Courier = Air or Courier = Rail?", null],
    ["Show the lowest and highest Fee for each Depot", null],
  ],
  marketing: [
    [
      "Average Spend by Channel",
      "SELECT Channel,AVG(Spend) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Sum Clicks in 2025",
      "SELECT SUM(Clicks) FROM dataset WHERE \"Run Date\" LIKE '2025-%'",
    ],
    [
      "Count rows by Campaign",
      "SELECT Campaign,COUNT(*) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Bottom 1 Channel by Spend",
      "SELECT Channel,SUM(Spend) FROM dataset GROUP BY 1 ORDER BY 2,1 LIMIT 1",
    ],
    [
      "Tell me what the combined Spend was in 2024",
      "SELECT SUM(Spend) FROM dataset WHERE \"Run Date\" LIKE '2024-%'",
    ],
    [
      "What does Clicks add up to for every Channel?",
      "SELECT Channel,SUM(Clicks) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Please give me the average value for Spend by Channel",
      "SELECT Channel,AVG(Spend) FROM dataset GROUP BY 1 ORDER BY 1",
    ],
    [
      "Which Channel generated the greatest number of Clicks?",
      "SELECT Channel,SUM(Clicks) FROM dataset GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 1",
    ],
    [
      "Which Channel delivered the fewest Clicks for Spring?",
      "SELECT Channel,SUM(Clicks) FROM dataset WHERE Campaign='Spring' GROUP BY 1 ORDER BY 2,1 LIMIT 1",
    ],
    ["How low did Spend go across the file?", "SELECT MIN(Spend) FROM dataset"],
    [
      "What was the peak value of Clicks in our table?",
      "SELECT MAX(Clicks) FROM dataset",
    ],
    [
      "How many Campaigns do we have if we ignore duplicates?",
      "SELECT COUNT(DISTINCT Campaign) FROM dataset",
    ],
    [
      "How many Campaign values are nonblank?",
      "SELECT COUNT(Campaign) FROM dataset",
    ],
    ["What is our count of rows in this data?", "SELECT COUNT(*) FROM dataset"],
    [
      "What did Spend average out to by month?",
      'SELECT substr("Run Date",1,7),AVG(Spend) FROM dataset GROUP BY 1 ORDER BY 1',
    ],
    [
      "How much Spend was there where Channel = Web?",
      "SELECT SUM(Spend) FROM dataset WHERE Channel='Web'",
    ],
    ["Is Spend looking good?", null],
    ["How many Clicks will we get next year?", null],
    ["Average Spend by Channel and Campaign", null],
    ["Which Channel has more Clicks than last month?", null],
  ],
};
