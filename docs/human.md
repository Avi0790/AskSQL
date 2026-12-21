# Independent question studies

**Status — awaiting submissions.** The v5.1 spreadsheet comparison uses 56 AI-written requests and the original v5 study uses 60. The older store comparison uses 260. These sets do not represent independent users.

## Spreadsheet study for v5.1

Record the release commit. Invite 5–10 people who have not seen the demo or examples to use only the [spreadsheet form](https://avi0790.github.io/AskSQL/#sheet-questions). Avoid suggesting any example questions. A short invitation follows.

> Would you help test a spreadsheet tool? Open this form before trying the demo. Look at the six fictional sales and write three questions in your own words. For each, say what you’d expect the answer to include. Please work independently without AI, use only the sample data and send the downloaded JSON file back to me privately. Leave out names and private information.
>
> https://avi0790.github.io/AskSQL/#sheet-questions

The form downloads the three questions and intentions to the participant's device. It sends nothing to the site. Keep the original wording and include difficult questions. Store one checked file per person in the ignored folder `experiment/sheets/`. Never commit raw responses or report synthetic tests as human answers.

```sh
node tools/sheet_human.mjs prepare experiment/sheets/*.json > experiment/sheet-labels.json
```

Intake copies only the text and intent. It rejects identical submissions, records source and code hashes and creates blank answer fields. Before running the app, two reviewers should independently calculate the expected answers on [these six rows](../web/example.mjs), resolve disagreements and record any ambiguities.

- Set each `reference` to an array of rows. For example, a single total looks like `[[810]]` and a leading group looks like `[["West",380]]`. Use numeric values for numbers. Use an empty array for a result with no rows. Put the grouping key first.
- Set `ordered` to `true` if ordering matters. Otherwise the scorer compares full rows in any order, including duplicates. Review exact numeric values before scoring.
- Use `"DECLINE"` when the question is genuinely ambiguous or the requested information is missing. If an answer is calculable from the file, provide it even when the grammar may be too limited.
- Keep the labels and hashes unchanged after scoring. Document any reference corrections separately. The scorer accepts expected values and does not run participant-supplied SQL.

```sh
node tools/sheet_human.mjs score experiment/sheet-labels.json > experiment/sheet-outcomes.json
```

Report the number of people, the raw denominators and every method’s counts. Separate declined answerable questions from correct refusals. The scorer compares the original six methods plus three v5.1 variants on the same six-row sample. The three new variants use the original trained classifier, no classifier or a keyword classifier with the same updated parser. Use the original release to score labels prepared with an earlier code hash. This single-table study cannot measure generalization across files. Manually check any suspicious matches and document accidental ties. Keep later fixes separate and recruit new participants for the next independent round.

## Earlier retail study


1. Record the release commit and keep a clean checkout. Recruit 5–10 people who have not seen the demo, examples or evaluation. Give them only the [blank question form](https://avi0790.github.io/AskSQL/#questions). Ask each person to work independently without an AI assistant.
2. Each person writes three questions in their own words about the fictional store and states what an answer should include. They download a JSON file and return it privately. The website never transmits answers. Do not request personal, employer or client information.
3. Store one file per person under `experiment/inbox/`, a git-ignored directory. Check for sensitive details and duplicate files. Keep the original wording. Keep every question, including difficult ones. Do not publish raw responses without permission.
4. Before running AskSQL, use the [schema](../data/schema.sql) to decide the intended result. Have a second person check references independently. Resolve disagreements and document ambiguities before seeing predictions. Use `DECLINE` for genuinely ambiguous or unavailable information. A difficult but answerable question needs reference SQL.
5. Evaluate once on the frozen release, report all counts and document any protocol deviations. Keep subsequent fixes separate. Use new volunteers for the next independent evaluation.

## Local scoring

From the repository root, after collecting the files, prepare an anonymized working copy. The program imports only the question and intent fields. It records source hashes and assigns sequential participant numbers. A file count cannot verify that the submissions came from distinct people.

```sh
python -m asksql.human prepare experiment/inbox/*.json > experiment/labels.json
```

Fill each blank `reference` in `experiment/labels.json` with one independently reviewed SQLite `SELECT` or `DECLINE`. Specify column order and sort order consistently with the participant's intent. Reference queries must run within the read-only evaluator's table, function, row and time limits. Keep a copy of the labeled file before scoring.

```sh
python -m asksql.human score experiment/labels.json > experiment/outcomes.json
```

The scorer checks release hashes, requires all references and runs them on both synthetic stores before generating predictions. It compares full rows, counts duplicates and respects the reference query's requested order. It reports counts and anonymous case IDs. It never imports a participant-supplied SQL field.

Report the number of independent authors and total questions, correct answers divided by answerable questions, wrong answers, missed answerable questions, appropriate declines and answers issued on questions that needed clarification. Show raw denominators. A small convenience sample provides usability evidence with limited generalizability.
