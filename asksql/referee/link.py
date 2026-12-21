"""Pick the tables and columns a question needs, with the evidence for each."""

from __future__ import annotations

import re
from collections import deque
from collections.abc import Mapping
from dataclasses import dataclass

from .catalog import Access, Catalog, Join, Policy
from .duties import spans


@dataclass(frozen=True)
class Link:
    table: str
    column: str | None
    span: str
    score: float


@dataclass(frozen=True)
class Linked:
    links: tuple[Link, ...]
    tables: tuple[str, ...]
    joins: tuple[Join, ...]
    schema: str  # the only schema text that a model gets to see


def _path(catalog: Catalog, have: set[str], goal: str) -> list[Join]:
    """Shortest foreign-key path from the chosen tables to one more table."""
    queue: deque[tuple[str, list[Join]]] = deque((t, []) for t in sorted(have))
    seen = set(have)
    while queue:
        table, route = queue.popleft()
        if table == goal:
            return route
        for join in catalog.joins:
            for here, there in ((join.left, join.right), (join.right, join.left)):
                if here == table and there not in seen:
                    seen.add(there)
                    queue.append((there, [*route, join]))
    return []


def link(
    question: str, catalog: Catalog, policy: Policy, lookup: Mapping[str, tuple[str, str]]
) -> Linked:
    q = question.lower()
    links = [Link(t, c, text, 1.0) for text, t, c in spans(question, lookup)]
    for table in catalog.tables:
        for word in table.words:
            if re.search(rf"\b{re.escape(word)}\b", q):
                links.append(Link(table.name, None, word, 0.6))
        for column in table.columns:
            for word in column.words:
                if re.search(rf"\b{re.escape(word)}\b", q):
                    links.append(Link(table.name, column.name, word, 0.8))
    if "$" in question or re.search(r"\bdollars?\b|\bprice|\bcost", q):
        for table in catalog.tables:
            for column in table.columns:
                if column.name.endswith("_cents"):
                    links.append(Link(table.name, column.name, "$", 0.5))
    chosen: set[str] = set()
    joins: list[Join] = []
    for item in sorted(links, key=lambda x: (-x.score, x.table)):
        if chosen and item.table not in chosen:
            for join in _path(catalog, chosen, item.table):
                joins += [join] if join not in joins else []
                chosen |= {join.left, join.right}
        chosen.add(item.table)
    if not chosen:  # no evidence: show everything rather than guess
        chosen, joins = {t.name for t in catalog.tables}, list(catalog.joins)
    lines = []
    for table in catalog.tables:
        if table.name in chosen:
            columns = [
                f"{c.name} {c.kind}"
                + (" /* masked */" if policy.access(table.name, c.name) is Access.MASK else "")
                for c in table.columns
                if policy.access(table.name, c.name) is not Access.DENY
            ]
            lines.append(f"{table.name}({', '.join(columns)}) -- key {table.key}")
    lines += [f"{j.left}.{j.column} = {j.right}.{j.column}" for j in joins]
    tables = tuple(t.name for t in catalog.tables if t.name in chosen)
    return Linked(tuple(links), tables, tuple(joins), "\n".join(lines))
