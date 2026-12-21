"""A record of one answer that another machine can re-run, now or after the data changes.

The hash is a checksum for storage and comparison. It is not a signature. Trust
comes from `verify`, which ignores the stored results and runs the SQL again.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Any

from .catalog import Catalog, Policy
from .duties import Duty
from .forks import Verdict, Witness, examine, plain, settled
from .guard import DIALECT, GuardError, guard
from .sandbox import QueryTimeout, Rows, Sandbox

VERSION = 1
Json = dict[str, Any]


def data_digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _seal(body: Json) -> Json:
    text = json.dumps(body, sort_keys=True, ensure_ascii=False)
    return {**body, "digest": hashlib.sha256(text.encode()).hexdigest()}


def _rows(rows: Rows) -> Json:
    return {
        "columns": list(rows.columns),
        "preview": plain(rows),
        "count": len(rows.rows),
        "truncated": rows.truncated,
        "hash": rows.digest(),
    }


def _witness(w: Witness | None) -> Json | None:
    if w is None:
        return None
    return {
        "entity": w.entity,
        "keys": list(w.keys[:20]),
        "size": len(w.keys),
        "minimal": w.minimal,
        "columns": list(w.details.columns),
        "rows": [list(r) for r in w.details.rows],
        "first": plain(w.first),
        "second": plain(w.second),
    }


def write(
    question: str, sql: str, verdict: Verdict, duties: tuple[Duty, ...], pins: dict[str, int],
    catalog: Catalog, policy: Policy, data: str,
) -> Json:  # fmt: skip
    return _seal(
        {
            "version": VERSION,
            "question": question,
            "sql": sql,
            "pins": pins,
            "role": policy.role,
            "tenant": policy.tenant,
            "catalog": catalog.digest(),
            "data": data,
            "duties": [{"span": d.span, "need": d.need, "met": d.met} for d in duties],
            "forks": [
                {
                    "name": f.name,
                    "question": f.question,
                    "options": list(f.options),
                    "pinned_by": f.pinned,
                }
                for f in verdict.forks
            ],
            "worlds": [
                {
                    "choices": dict(w.choices),
                    "sql": w.query.tree.sql(dialect=DIALECT),
                    **_rows(w.rows),
                }
                for w in verdict.worlds
            ],
            "agreed": verdict.agreed,
            "settled": settled(question, verdict),
            "ask": verdict.ask.name if verdict.ask else None,
            "witness": _witness(verdict.witness),
        }
    )


def intact(receipt: Json) -> bool:
    body = {k: v for k, v in receipt.items() if k != "digest"}
    return bool(_seal(body)["digest"] == receipt.get("digest"))


def _again(receipt: Json, path: Path, catalog: Catalog, policy: Policy) -> Verdict:
    """Treat a receipt as untrusted input. Its SQL passes the guard like any other."""
    box = Sandbox(path, catalog, policy)
    try:
        base = guard(str(receipt["sql"]), catalog, policy)
        pins = {str(k): int(v) for k, v in receipt["pins"].items()}
        return examine(base, str(receipt["question"]), catalog, policy, box, pins)
    finally:
        box.close()


def verify(receipt: Json, path: Path, catalog: Catalog, policy: Policy) -> list[str]:
    """Return every reason not to believe this receipt. An empty list means it holds."""
    problems = [] if intact(receipt) else ["The checksum does not match the contents."]
    if receipt.get("version") != VERSION:
        return [*problems, "Unknown receipt version."]
    if (receipt.get("role"), receipt.get("tenant")) != (policy.role, policy.tenant):
        return [*problems, "This receipt was issued under a different access policy."]
    if receipt.get("catalog") != catalog.digest():
        problems.append("The schema notes have changed since this was issued.")
    if receipt.get("data") != data_digest(path):
        return [*problems, "The data has changed. Use recheck to compare the readings."]
    try:
        now = _again(receipt, path, catalog, policy)
    except (GuardError, QueryTimeout, KeyError, TypeError, ValueError, AttributeError) as err:
        return [*problems, f"The stored query cannot run: {err}"]
    fresh = [(dict(w.choices), w.rows.digest()) for w in now.worlds]
    stored = [(w["choices"], w["hash"]) for w in receipt["worlds"]]
    if fresh != stored:
        problems.append("Running the readings again gives different results.")
    if now.agreed != receipt["agreed"] or _witness(now.witness) != receipt["witness"]:
        problems.append("The stored verdict does not follow from the data.")
    return problems


class Drift(StrEnum):
    SAME = "same"
    VALUE = "value_changed"  # new numbers, and every reading still agrees
    SPLIT = "readings_split"  # the open choice did not matter before and matters now
    MERGED = "readings_merged"
    OPEN = "still_open"


@dataclass(frozen=True)
class Recheck:
    drift: Drift
    before: list[list[Any]]
    verdict: Verdict


def recheck(receipt: Json, path: Path, catalog: Catalog, policy: Policy) -> Recheck:
    """Run a saved answer on newer data and say whether its meaning is still settled."""
    if not intact(receipt):
        raise ValueError("The checksum does not match the contents.")
    if (receipt["role"], receipt["tenant"]) != (policy.role, policy.tenant):
        raise ValueError("This receipt was issued under a different access policy.")
    now = _again(receipt, path, catalog, policy)
    was, is_now = bool(receipt["settled"]), settled(str(receipt["question"]), now)
    if was and not is_now:
        drift = Drift.SPLIT
    elif is_now and not was:
        drift = Drift.MERGED
    elif not is_now:
        drift = Drift.OPEN
    else:
        same = now.worlds[0].rows.digest() == receipt["worlds"][0]["hash"]
        drift = Drift.SAME if same else Drift.VALUE
    return Recheck(drift, receipt["worlds"][0]["preview"], now)
