# Two-minute AskSQL walkthrough

Use the [live spreadsheet demo](https://avi0790.github.io/AskSQL/#sample). All six rows are fictional. Keep the same dataset throughout the demonstration.

## 0:00–0:25 · The question

A store manager wants to find the region with the most sales and check the answer. Click **Preview**. Each row is a sale, with the total value in Sales. Type “Which Region brought in the most Sales?” and run the query. West leads with 380.

## 0:25–0:50 · The AI decision

Show **Use file model**. Turning it off leaves this wording unresolved. Turn it on and open **How the query was built**. A small PyTorch transformer running in JavaScript recognizes a request to rank groups by total sales. The compiler builds SQL using the matched columns. Point out the sum, grouping, descending order and one-row limit. The displayed model score can still be wrong.

## 0:50–1:10 · Check the numbers

Select West in **File overview**. The sales of 260 and 120 add up to 380. East has 280 and South has 150. All three regions add up to 810. The overview continues to describe the entire file when you filter a question.

## 1:10–1:35 · An ambiguous request

Ask “Tell me about Sales”. Choose the sum from the clarification buttons. Ask “By Product” followed by “What about West?” The result separates Bench 260 and Planter 120. Point to the region filter and the product grouping in the SQL.

## 1:35–2:00 · The test

Open [Evaluation](https://avi0790.github.io/AskSQL/#evaluation) and choose **V5 · original spreadsheets**. Each answer needed to match reference SQL on two versions of the data. The model answered 46 of 48 answerable development questions correctly, against 12 with the model disabled. A keyword alternative also matched 46. Both declined all 12 unsupported requests. An independent test with people who have never seen these prompts is the next step.

## Questions to prepare for

**What changed from the earlier project?** The v3 retail rules made most of that model’s decisions redundant. V5 gives the spreadsheet model a distinct task. For supported conversational phrasing it selects the operation. The compiler can reject an incompatible choice. Direct commands such as “Sum Sales” still use rules.

**Why keep a model if keywords tie?** The model is an experiment in recognizing phrasing across different column names. So far the keyword approach has matched its accuracy on these questions. Before choosing a production approach, compare both on blind questions, including false answers, missed questions and latency. A simpler classifier may be sufficient.

**What data reaches the network?** The browser replaces matched column names with field and grouping placeholders and sets filters aside. The classifier reads that token sequence. SQLite uses the local rows. There is no remote AI service.

**How can this fail?** The vocabulary is small. Unrecognized words can trigger a refusal. A plausible interpretation can still choose the wrong operation. Confirm the generated calculation and check source rows. Never promise general chat, verified business savings or accuracy on other people's files.

**How was this built?** The implementation, training examples, tests and documentation used AI coding assistance. Be clear about the work you personally did and the parts you can explain. Keep all employer and client data out of your demo.

## Optional check with a new spreadsheet

Open the [order lines](https://avi0790.github.io/AskSQL/#orders) in a fresh tab. The March question returns two orders over $500. Select **Inspect totals by ID**. A-02 contributes $120 and $430 on two lines, which together qualify. A-03 is exactly $500 and falls outside the threshold. Point out that the rules handled this calculation. The v5.1 evaluation uses AI-written questions we used during development. The model and keyword versions both matched 40 of 40 answerable questions on both files.
