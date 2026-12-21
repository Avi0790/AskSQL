"""List the readings a question leaves open, run them all, and find where they part.

A fork is a rewrite of the query tree that a reasonable person could also have
meant. Words in the question can pin a fork shut. Open forks are combined into
"worlds". Each world runs on the real data. If every world returns the same
rows, the open choice does not matter today and nobody needs to be asked.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from itertools import product
from math import log2

import sqlglot
from sqlglot import exp

from .catalog import Catalog, DefaultScope, MeasureRival, Policy, Population
from .guard import DIALECT, Guarded, guard, seal
from .sandbox import KEEP, QueryTimeout, Rows, Sandbox, Value

MAX_WORLDS = 16
Rewrite = Callable[[exp.Query], exp.Query | None]


@dataclass(frozen=True)
class Fork:
    name: str
    question: str
    options: tuple[str, str]  # labels for the issued reading and its rival
    entity: str | None  # table whose rows can witness the difference
    rewrite: Rewrite
    pinned: str | None = None  # the words, or the saved decision, that settle it


@dataclass(frozen=True)
class World:
    choices: tuple[tuple[str, int], ...]
    query: Guarded
    rows: Rows

    @property
    def subject_key(self) -> str:
        """Masked names all look alike, so compare them only through the session key."""
        return self.rows.key if any(self.query.masked) else ""


@dataclass(frozen=True)
class Witness:
    entity: str
    keys: tuple[int, ...]
    details: Rows
    first: Rows
    second: Rows
    minimal: bool


@dataclass(frozen=True)
class Verdict:
    forks: tuple[Fork, ...]
    worlds: tuple[World, ...]
    ask: Fork | None
    witness: Witness | None

    @property
    def agreed(self) -> bool:
        """True only when complete results match. A shared first page proves nothing."""
        complete = len(self.worlds) == 1 or not any(w.rows.truncated for w in self.worlds)
        return self.ask is None and complete

    @property
    def subject(self) -> tuple[str, ...] | None:
        """The names every reading returns, even if the figures beside them differ."""
        if any(w.rows.truncated or not w.rows.rows for w in self.worlds):
            return None
        names = {
            tuple(tuple(v for v in row if isinstance(v, str)) for row in w.rows.rows)
            for w in self.worlds
        }
        keys = {w.subject_key for w in self.worlds}
        first = next(iter(names))
        return first[0] if len(names) == len(keys) == 1 and len(first) == 1 and first[0] else None


def _pin(question: str, patterns: tuple[str, ...]) -> str | None:
    for pattern in patterns:
        if match := re.search(pattern, question, re.I):
            return match.group(0)
    return None


def _root(tree: exp.Query) -> exp.Select | None:
    return tree if isinstance(tree, exp.Select) else None


def _is_scope(node: exp.Expr, scope: DefaultScope) -> bool:
    return (
        isinstance(node, exp.EQ)
        and isinstance(node.this, exp.Column)
        and node.this.name == scope.column
        and isinstance(node.expression, exp.Literal)
        and node.expression.this == scope.value
    )


def _tables(select: exp.Select) -> Iterator[exp.Table]:
    start = select.args.get("from_")
    joins = select.args.get("joins") or []
    for item in ([start] if start else []) + list(joins):
        if isinstance(item.this, exp.Table):
            yield item.this


def _scope_fork(tree: exp.Query, scope: DefaultScope, question: str) -> Fork | None:
    uses = any(t.name == scope.table for t in tree.find_all(exp.Table))
    others = [
        c
        for c in tree.find_all(exp.Column)
        if c.name == scope.column and not (c.parent and _is_scope(c.parent, scope))
    ]
    if not uses or others:  # another status rule or a status column is already explicit
        return None
    filtered = any(_is_scope(n, scope) for n in tree.find_all(exp.EQ))

    def drop(source: exp.Query) -> exp.Query | None:
        copy = source.copy()
        for node in [n for n in copy.find_all(exp.EQ) if _is_scope(n, scope)]:
            node.replace(exp.true())
        return copy

    def add(source: exp.Query) -> exp.Query | None:
        copy = source.copy()
        for select in list(copy.find_all(exp.Select)):
            for table in _tables(select):
                if table.name == scope.table:
                    column = exp.column(scope.column, table=table.alias_or_name, quoted=True)
                    select.where(column.eq(exp.Literal.string(scope.value)), copy=False)
        return copy

    options = (scope.keep, scope.drop) if filtered else (scope.drop, scope.keep)
    return Fork(
        f"scope:{scope.table}.{scope.column}",
        f"Should this use {options[0]} or {options[1]}?",
        options,
        scope.table,
        drop if filtered else add,
        _pin(question, scope.pins),
    )


def _measure_fork(tree: exp.Query, rival: MeasureRival, question: str) -> Fork | None:
    if not re.search(rf"\b{rival.noun}\b", question, re.I):
        return None

    def bare(node: exp.Expr) -> str:
        copy = node.copy()
        names = {t.alias_or_name: t.name for t in tree.find_all(exp.Table)}
        for column in copy.find_all(exp.Column):
            column.replace(exp.column(column.name, table=names.get(column.table, column.table)))
        return copy.sql(DIALECT)

    forms = [bare(sqlglot.parse_one(s, dialect=DIALECT)) for s in (rival.first, rival.second)]
    root = _root(tree)
    if root is None:
        return None
    now = {bare(a) for s in tree.find_all(exp.Select) for a in s.find_all(exp.AggFunc)}
    side = next((i for i, form in enumerate(forms) if form in now), None)
    if side is None or forms[1 - side] in now:
        return None

    def swap(source: exp.Query) -> exp.Query | None:
        copy = source.copy()
        for select in copy.find_all(exp.Select):
            alias = {t.name: t.alias_or_name for t in _tables(select)}
            for node in [n for n in select.find_all(exp.AggFunc) if bare(n) == forms[side]]:
                other = sqlglot.parse_one((rival.first, rival.second)[1 - side], dialect=DIALECT)
                for column in list(other.find_all(exp.Column)):
                    if column.table not in alias:
                        return None
                    column.replace(exp.column(column.name, table=alias[column.table], quoted=True))
                node.replace(other)
        return copy

    labels = (rival.first_label, rival.second_label)
    return Fork(
        f"measure:{rival.noun}",
        f"Does “{rival.noun}” mean {labels[side]} or {labels[1 - side]}?",
        (labels[side], labels[1 - side]),
        "orders",
        swap,
        _pin(question, rival.pins),
    )


def _population_fork(tree: exp.Query, rule: Population, question: str) -> Fork | None:
    """Rewrite COUNT(DISTINCT event.key) per place as a count of the entity table."""
    root = _root(tree)
    if root is None or not re.search(rf"\b{rule.noun}\b", question, re.I):
        return None
    tables = {t.name: t.alias_or_name for t in _tables(root)}
    if set(tables) != {rule.event_table, rule.entity_table}:
        return None
    entity = tables[rule.entity_table]
    counts = [c for c in root.find_all(exp.Count) if isinstance(c.this, exp.Distinct)]
    if len(counts) != 1 or [c.name for c in counts[0].find_all(exp.Column)] != [rule.key]:
        return None
    filters = root.args.get("where")
    event_columns = [c for c in root.find_all(exp.Column) if c.table and c.table != entity]
    allowed = {rule.key, "status"}
    if any(c.name not in allowed for c in event_columns):
        return None  # a date or a product already says that activity matters

    def listed(source: exp.Query) -> exp.Query | None:
        copy = source.copy()
        assert isinstance(copy, exp.Select)
        keep = []
        if filters is not None:
            for part in (
                filters.this.flatten() if isinstance(filters.this, exp.And) else [filters.this]
            ):
                if all(c.table == entity for c in part.find_all(exp.Column)):
                    keep.append(part.copy())
        for count in list(copy.find_all(exp.Count)):
            count.replace(exp.Count(this=exp.Star()))
        copy.set(
            "from_", exp.From(this=exp.alias_(exp.to_table(rule.entity_table), entity, table=True))
        )
        copy.set("joins", None)
        copy.set("where", exp.Where(this=exp.and_(*keep)) if keep else None)
        return copy

    return Fork(
        f"population:{rule.noun}",
        f"Does “{rule.noun}” mean {rule.seen} or {rule.listed}?",
        (rule.seen, rule.listed),
        rule.entity_table,
        listed,
        _pin(question, rule.pins),
    )


def _tie_fork(tree: exp.Query, question: str) -> Fork | None:
    """LIMIT n silently drops rows that tie with the last one shown."""
    root = _root(tree)
    if root is None:
        return None
    order, limit = root.args.get("order"), root.args.get("limit")
    windows = [w for w in root.find_all(exp.Window) if isinstance(w.this, exp.RowNumber)]

    if order is not None and limit is not None:
        lead = order.expressions[0]
        names = [s.alias_or_name for s in root.selects]
        key = lead.this
        found = next(
            (n for n, s in zip(names, root.selects, strict=True)
             if (isinstance(key, exp.Column) and not key.table and key.name == n)
             or s.unalias() == key),
            None,
        )  # fmt: skip
        if found is None:
            return None

        def ranked(source: exp.Query) -> exp.Query | None:
            copy = source.copy()
            assert isinstance(copy, exp.Select)
            if copy.args.get("order") is None or copy.args.get("limit") is None:
                return None
            inner = copy.copy()
            inner.set("order", None)
            inner.set("limit", None)
            top = copy.args["order"].expressions[0]
            rank = exp.Window(
                this=exp.Rank(),
                order=exp.Order(
                    expressions=[
                        exp.Ordered(
                            this=exp.column(found, table="_t", quoted=True),
                            desc=bool(top.args.get("desc")),
                        )
                    ]
                ),
            )
            columns = [exp.column(n, table="_t", quoted=True) for n in names]
            middle = exp.select(*columns, exp.alias_(rank, "_place")).from_(inner.subquery("_t"))
            return (
                exp.select(*[exp.column(n, table="_r", quoted=True) for n in names])
                .from_(middle.subquery("_r"))
                .where(exp.column("_place", table="_r") <= copy.args["limit"].expression.copy())
            )

        rewrite: Rewrite = ranked
    elif windows and len(windows) == 1:

        def rerank(source: exp.Query) -> exp.Query | None:
            copy = source.copy()
            for window in copy.find_all(exp.Window):
                if isinstance(window.this, exp.RowNumber):
                    window.this.replace(exp.Rank())
                    window.args["order"].set("expressions", window.args["order"].expressions[:1])
            return copy

        rewrite = rerank
    else:
        return None
    return Fork(
        "ties",
        "Show only the rows you asked for, or every row tied with the last one?",
        ("exactly the number requested", "include every tie"),
        None,
        rewrite,
        _pin(question, (r"\bties?\b|\btied\b|\balphabetic\w*\b",)),
    )


def _edge_fork(tree: exp.Query, question: str) -> Fork | None:
    """'After March 3' and 'between 5 and 10' do not say whether the edge counts."""
    vague = re.search(r"\b(?:between|since|after|before|until|till)\b", question, re.I)
    if vague is None:
        return None
    flips: dict[type[exp.Expr], type[exp.Binary]] = {
        exp.GT: exp.GTE, exp.GTE: exp.GT, exp.LT: exp.LTE, exp.LTE: exp.LT,
    }  # fmt: skip

    def flip(source: exp.Query) -> exp.Query | None:
        copy = source.copy()
        changed = False
        for node in list(copy.find_all(*flips, exp.Between)):
            if isinstance(node, exp.Between):
                low = exp.GT(this=node.this.copy(), expression=node.args["low"].copy())
                high = exp.LT(this=node.this.copy(), expression=node.args["high"].copy())
                node.replace(exp.paren(exp.and_(low, high)))
                changed = True
                continue
            if node.expression.name == "_place" or isinstance(node.this, exp.Window):
                continue
            node.replace(
                flips[type(node)](this=node.this.copy(), expression=node.expression.copy())
            )
            changed = True
        return copy if changed else None

    if flip(tree) is None:
        return None
    return Fork(
        "edges",
        f"Does “{vague.group(0)}” include the boundary itself?",
        ("as issued", "the other way"),
        "orders",
        flip,
        _pin(question, (r"\binclusive\b|\bexclusive\b|\bincluding\b|\bon or\b",)),
    )


def find_forks(
    tree: exp.Query, question: str, catalog: Catalog, pins: Mapping[str, int] | None = None
) -> tuple[tuple[Fork, ...], exp.Query]:
    """Return every fork, and the tree after applying the reader's saved decisions."""
    found: list[Fork] = []
    for scope in catalog.scopes:
        found += [f] if (f := _scope_fork(tree, scope, question)) else []
    for rival in catalog.measures:
        found += [f] if (f := _measure_fork(tree, rival, question)) else []
    for rule in catalog.populations:
        found += [f] if (f := _population_fork(tree, rule, question)) else []
    found += [f] if (f := _edge_fork(tree, question)) else []
    found += [f] if (f := _tie_fork(tree, question)) else []
    result, settled = [], tree
    for fork in found:
        choice = (pins or {}).get(fork.name)
        if choice is None:
            result.append(fork)
            continue
        if choice == 1:
            settled = fork.rewrite(settled) or settled
        saved = f"your answer: {fork.options[choice]}"
        result.append(
            Fork(fork.name, fork.question, fork.options, fork.entity, fork.rewrite, saved)
        )
    return tuple(result), settled


def _entropy(groups: Mapping[str, int]) -> float:
    total = sum(groups.values())
    return -sum(n / total * log2(n / total) for n in groups.values())


def _best_question(forks: list[Fork], worlds: list[World]) -> Fork:
    """Ask the fork whose answer removes the most disagreement, worlds weighted equally."""

    def spread(items: list[World]) -> float:
        counts: dict[str, int] = {}
        for world in items:
            counts[world.rows.key] = counts.get(world.rows.key, 0) + 1
        return _entropy(counts) if counts else 0.0

    def left(fork: Fork) -> float:
        sides = [[w for w in worlds if dict(w.choices)[fork.name] == i] for i in (0, 1)]
        return sum(len(side) / len(worlds) * spread(side) for side in sides)

    return min(forks, key=left)


def _restricted(tree: exp.Query, table: str, key: str) -> exp.Query:
    copy = tree.copy()
    for node in list(copy.find_all(exp.Table)):
        if node.name == table:
            inner = sqlglot.parse_one(
                f'SELECT * FROM "{table}" WHERE "{key}" IN (SELECT k FROM {KEEP})', dialect=DIALECT
            )
            assert isinstance(inner, exp.Select)
            node.replace(inner.subquery(node.alias_or_name))
    return copy


def shrink(
    keys: list[int], differs: Callable[[list[int]], bool], budget: int
) -> tuple[list[int], bool]:
    """Delta debugging (Zeller and Hildebrandt). Returns a set where no single key can go."""
    pieces, tests = 2, 0
    while len(keys) > 1:
        size = max(1, len(keys) // pieces)
        chunks = [keys[i : i + size] for i in range(0, len(keys), size)]
        smaller = None
        options = (
            chunks
            if pieces == 2
            else chunks + [[k for k in keys if k not in set(chunk)] for chunk in chunks]
        )
        for option in options:
            if tests >= budget:
                return keys, False
            tests += 1
            if option and len(option) < len(keys) and differs(option):
                smaller = option
                break
        if smaller is not None:
            pieces = 2 if len(smaller) <= size else max(pieces - 1, 2)
            keys = smaller
        elif size == 1:
            return keys, True
        else:
            pieces = min(pieces * 2, len(keys))
    return keys, True


def find_witness(
    fork: Fork, first: World, second: World, catalog: Catalog, policy: Policy, box: Sandbox,
    budget: int = 160,
) -> Witness | None:  # fmt: skip
    table = catalog.table(fork.entity) if fork.entity else None
    if table is None:
        return None
    kept = [_restricted(w.query.tree, table.name, table.key) for w in (first, second)]
    if any(t == w.query.tree for t, w in zip(kept, (first, second), strict=True)):
        return None

    # The trees already passed the guard. Only the host's own key filter is new.
    pair = [seal(t, policy, w.query) for t, w in zip(kept, (first, second), strict=True)]

    def differs(keys: list[int]) -> bool:
        box.keep(keys)
        return box.run(pair[0]).key != box.run(pair[1]).key

    listing = guard(f'SELECT "{table.key}" FROM "{table.name}"', catalog, policy)
    keys = box.keys(listing)
    try:
        if not differs(keys):
            return None
        small, minimal = shrink(keys, differs, budget)
        box.keep(small)
        results = [box.run(q) for q in pair]
    except QueryTimeout:
        return None
    shown = small[:5]
    columns = ", ".join(
        f'"{c.name}"' for c in table.columns if policy.access(table.name, c.name) != "deny"
    )
    marks = ", ".join(str(k) for k in shown)
    details = guard(
        f'SELECT {columns} FROM "{table.name}" WHERE "{table.key}" IN ({marks})', catalog, policy
    )
    return Witness(table.name, tuple(small), box.run(details), results[0], results[1], minimal)


def examine(
    base: Guarded, question: str, catalog: Catalog, policy: Policy, box: Sandbox,
    pins: Mapping[str, int] | None = None, witness: bool = True,
) -> Verdict:  # fmt: skip
    forks, tree = find_forks(base.tree, question, catalog, pins)
    open_forks = [f for f in forks if f.pinned is None]
    if 2 ** len(open_forks) > MAX_WORLDS:
        raise ValueError("This question leaves too many choices open. Ask something narrower.")
    worlds: list[World] = []
    for bits in product((0, 1), repeat=len(open_forks)):
        variant: exp.Query | None = tree
        for fork, bit in zip(open_forks, bits, strict=True):
            if bit and variant is not None:
                variant = fork.rewrite(variant)
        if variant is None:
            continue
        query = guard(variant, catalog, policy)
        choices = tuple((f.name, b) for f, b in zip(open_forks, bits, strict=True))
        worlds.append(World(choices, query, box.run(query)))
    if len({w.rows.key for w in worlds}) == 1:
        return Verdict(forks, tuple(worlds), None, None)
    ask = _best_question(open_forks, worlds)
    pair = _closest_pair(ask, worlds)
    proof = find_witness(ask, *pair, catalog, policy, box) if witness and pair else None
    return Verdict(forks, tuple(worlds), ask, proof)


def _closest_pair(fork: Fork, worlds: list[World]) -> tuple[World, World] | None:
    """Two worlds that differ in this one choice and in their rows."""
    for a in worlds:
        for b in worlds:
            left, right = dict(a.choices), dict(b.choices)
            if left.pop(fork.name) == 0 and right.pop(fork.name) == 1 and left == right:
                if a.rows.key != b.rows.key:
                    return a, b
    return None


def settled(question: str, verdict: Verdict) -> bool:
    """Is there one answer to give? "Which city has the most orders?" asks for a city."""
    names = re.match(r"\s*(?:which|who|what (?!is|was|were|are))\b", question, re.I)
    return verdict.agreed or (names is not None and verdict.subject is not None)


def plain(rows: Rows, limit: int = 3) -> list[list[Value]]:
    return [list(row) for row in rows.rows[:limit]]
