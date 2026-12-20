# Independent question study

**Status — awaiting submissions.** The 260 earlier questions are AI-written. This protocol keeps new questions separate. No sample or automated test counts as a person.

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
