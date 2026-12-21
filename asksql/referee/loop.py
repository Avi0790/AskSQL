"""Question in, checked answer out. A proposer guesses. Everything else is code."""

from __future__ import annotations

import json
import sqlite3
import subprocess
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path
from typing import Protocol

from asksql.data.config import ROOT

from .catalog import Catalog, Policy, values
from .duties import Duty, duties
from .forks import Verdict, examine, settled
from .guard import DIALECT, Code, Guarded, GuardError, guard
from .link import Linked, link
from .receipt import Json, data_digest, write
from .sandbox import QueryTimeout, Sandbox

MAX_ATTEMPTS = 3
# Asking a model to retry these would turn an access rule into a puzzle for it.
FINAL = {Code.DENIED, Code.MASKED_USE, Code.NOT_SELECT}


class State(StrEnum):
    LINKED = "linked"
    PROPOSED = "proposed"
    GUARDED = "guarded"
    CHECKED = "checked"
    EXAMINED = "examined"
    ANSWER = "answer"
    ASK = "ask"
    REFUSE = "refuse"


@dataclass(frozen=True)
class Feedback:
    sql: str
    code: str
    message: str


class Proposer(Protocol):
    def propose(self, question: str, schema: Linked, feedback: Sequence[Feedback]) -> str:
        """Return one SELECT, or an empty string to decline."""
        ...


class NodeProposer:
    """The retail planner that already ships in this repository. It ignores feedback."""

    def propose(self, question: str, schema: Linked, feedback: Sequence[Feedback]) -> str:
        done = subprocess.run(
            ["node", "tools/query.mjs", "--batch"], cwd=ROOT, input=json.dumps([question]),
            capture_output=True, text=True, check=True, timeout=30,
        )  # fmt: skip
        return str(json.loads(done.stdout)[0]["sql"])


@dataclass(frozen=True)
class CommandProposer:
    """Any program, including one that calls a language model.

    It reads {"question", "schema", "feedback"} on stdin and prints one SELECT.
    """

    argv: tuple[str, ...]
    timeout: float = 60

    def propose(self, question: str, schema: Linked, feedback: Sequence[Feedback]) -> str:
        body = {
            "question": question,
            "schema": schema.schema,
            "feedback": [vars(f) for f in feedback],
        }
        done = subprocess.run(
            self.argv, input=json.dumps(body), capture_output=True, text=True, check=True,
            timeout=self.timeout,
        )  # fmt: skip
        return done.stdout.strip()


@dataclass
class ReplayProposer:
    """Recorded answers, so an evaluation never depends on a live model."""

    answers: Mapping[str, Sequence[str]]

    def propose(self, question: str, schema: Linked, feedback: Sequence[Feedback]) -> str:
        tries = self.answers.get(question, [""])
        return tries[min(len(feedback), len(tries) - 1)]


@dataclass(frozen=True)
class Step:
    state: State
    note: str
    ms: float


@dataclass(frozen=True)
class Outcome:
    state: State
    message: str
    verdict: Verdict | None
    duties: tuple[Duty, ...]
    receipt: Json | None
    trace: tuple[Step, ...]
    attempts: int


@dataclass
class Referee:
    path: Path
    catalog: Catalog
    policy: Policy
    proposer: Proposer
    _lookup: dict[str, tuple[str, str]] = field(init=False)
    _data: str = field(init=False)

    def __post_init__(self) -> None:
        with sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True) as db:
            self._lookup = values(db, self.catalog)
        db.close()
        self._data = data_digest(self.path)

    def ask(self, question: str, pins: Mapping[str, int] | None = None) -> Outcome:
        trace: list[Step] = []
        clock = time.monotonic()

        def step(state: State, note: str) -> None:
            nonlocal clock
            now = time.monotonic()
            trace.append(Step(state, note, round((now - clock) * 1000, 2)))
            clock = now

        def stop(state: State, message: str, verdict: Verdict | None = None,
                 receipt: Json | None = None) -> Outcome:  # fmt: skip
            step(state, message)
            return Outcome(state, message, verdict, owed, receipt, tuple(trace), attempts)

        saved = dict(pins or {})
        owed: tuple[Duty, ...] = ()
        attempts = 0
        schema = link(question, self.catalog, self.policy, self._lookup)
        step(State.LINKED, ", ".join(schema.tables))
        feedback: list[Feedback] = []
        checked: Guarded | None = None
        box = Sandbox(self.path, self.catalog, self.policy)
        try:
            while attempts < MAX_ATTEMPTS:
                attempts += 1
                sql = self.proposer.propose(question, schema, tuple(feedback))
                step(State.PROPOSED, f"attempt {attempts}")
                if not sql:
                    return stop(State.REFUSE, "The planner has no query for this question.")
                if any(sql == f.sql for f in feedback):
                    break  # the same query again means that feedback is not helping
                try:
                    query = guard(sql, self.catalog, self.policy)
                except GuardError as err:
                    if err.code in FINAL:
                        return stop(State.REFUSE, str(err))
                    feedback.append(Feedback(sql, err.code, str(err)))
                    continue
                step(State.GUARDED, "policy applied")
                owed = duties(question, query.tree, self.catalog, self._lookup)
                missing = [d for d in owed if not d.met]
                if missing:
                    text = "; ".join(f"“{d.span}” needs {d.need}" for d in missing)
                    feedback.append(Feedback(sql, "unmet_duty", text))
                    continue
                step(State.CHECKED, f"{len(owed)} parts of the question accounted for")
                checked = query
                break
            if checked is None:
                return stop(State.REFUSE, f"No query passed the checks. {feedback[-1].message}")
            try:
                verdict = examine(checked, question, self.catalog, self.policy, box, saved)
            except (QueryTimeout, sqlite3.Error, ValueError) as err:
                return stop(State.REFUSE, str(err))
            step(State.EXAMINED, f"{len(verdict.worlds)} readings, {box.runs} queries")
            record = write(
                question, checked.tree.sql(dialect=DIALECT), verdict, owed, saved,
                self.catalog, self.policy, self._data,
            )  # fmt: skip
            if verdict.ask is not None and settled(question, verdict):
                assert verdict.subject is not None
                name = " / ".join(verdict.subject)
                note = f"Every reading names {name}. Only the figure beside it changes."
                return stop(State.ANSWER, note, verdict, record)
            if verdict.ask is not None:
                return stop(State.ASK, verdict.ask.question, verdict, record)
            if not verdict.agreed:
                message = "The result was cut at the row limit, so the readings cannot be compared."
                return stop(State.ANSWER, message, verdict, record)
            count = len(verdict.worlds)
            note = "One reading." if count == 1 else f"All {count} readings give this answer."
            return stop(State.ANSWER, note, verdict, record)
        finally:
            box.close()
