"""What the question asks for, checked against the query tree without a model.

Each duty ties a span of the question to something the SQL must contain. This
catches a query that runs fine and answers a different question. The rules were
written against question set A only. Sets B and Challenge were held back.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

from sqlglot import exp

from .catalog import Catalog

SMALL = {
    w: i
    for i, w in enumerate(
        "zero one two three four five six seven eight nine ten eleven twelve".split()
    )
}
MONTHS = (
    "january february march april may june july august september october november december".split()
)


@dataclass(frozen=True)
class Duty:
    span: str
    need: str
    met: bool


@dataclass(frozen=True)
class Shape:
    """The facts about a query tree that the rules ask for."""

    tables: frozenset[str]
    columns: frozenset[str]  # table.column
    texts: frozenset[str]
    numbers: frozenset[float]
    aggregates: frozenset[str]
    counts: frozenset[str]
    groups: frozenset[str]
    outer_groups: int
    order_first: tuple[str, bool] | None  # sql, descending
    has_rank: bool
    limit: int | None
    outputs: int
    text: str


def shape(tree: exp.Query) -> Shape:
    names = {t.alias_or_name: t.name for t in tree.find_all(exp.Table)}
    columns = {f"{names.get(c.table, c.table)}.{c.name}" for c in tree.find_all(exp.Column)}
    literals = list(tree.find_all(exp.Literal))
    root = tree if isinstance(tree, exp.Select) else None
    order = root.args.get("order") if root else None
    first = None
    if order is not None and root is not None:
        key = order.expressions[0]
        label = key.this
        for item in root.selects:  # follow an alias back to its expression
            if isinstance(label, exp.Column) and not label.table and item.alias == label.name:
                label = item.unalias()
        first = (label.sql(), bool(key.args.get("desc")))
    group = root.args.get("group") if root else None
    limit = root.args.get("limit") if root else None
    return Shape(
        tables=frozenset(names.values()),
        columns=frozenset(columns),
        texts=frozenset(x.this.lower() for x in literals if x.is_string),
        numbers=frozenset(float(x.this) for x in literals if not x.is_string),
        aggregates=frozenset(type(a).__name__.lower() for a in tree.find_all(exp.AggFunc)),
        counts=frozenset(
            c.sql() for c in tree.find_all(exp.Count)
        ),
        groups=frozenset(
            g.sql() for s in tree.find_all(exp.Select) if s.args.get("group")
            for g in s.args["group"].expressions
        ),
        outer_groups=len(group.expressions) if group else 0,
        order_first=first,
        has_rank=any(True for _ in tree.find_all(exp.Window)),
        limit=int(limit.expression.this) if limit is not None else None,
        outputs=len(root.selects) if root else 0,
        text=tree.sql(),
    )  # fmt: skip


def spans(question: str, lookup: Mapping[str, tuple[str, str]]) -> list[tuple[str, str, str]]:
    """Find stored values in the question. The longest match wins."""
    words = list(re.finditer(r"[\w'’&.-]+", question))
    found, i = [], 0
    while i < len(words):
        for size in range(min(5, len(words) - i), 0, -1):
            text = question[words[i].start() : words[i + size - 1].end()].strip(".’'")
            text = re.sub(r"['’]s$", "", text)
            place = lookup.get(text.lower())
            # A one-word lowercase match is usually ordinary English, except for a status.
            if place and (size > 1 or text[0].isupper() or place[1] == "status"):
                found.append((text, *place))
                i += size - 1
                break
        i += 1
    return found


def _numbers(question: str) -> list[tuple[str, float, str]]:
    """Return (text, value, kind) for every number the SQL has to account for."""
    found: list[tuple[str, float, str]] = []
    rest = question

    def take(pattern: str, kind: str) -> None:
        nonlocal rest
        for m in re.finditer(pattern, rest, re.I):
            raw = m.group(1).lower().replace(",", "")
            value = SMALL[raw] if raw in SMALL else float(raw)
            found.append((m.group(0).strip(), value, kind))
        rest = re.sub(pattern, " ", rest, flags=re.I)

    take(r"\$\s?(\d[\d,]*(?:\.\d+)?)", "money")
    take(r"\b(\d[\d,]*(?:\.\d+)?) dollars?\b", "money")
    take(r"\b((?:19|20)\d\d)\b", "year")
    words = "|".join(w for w in SMALL if w not in ("zero", "one"))
    take(
        rf"\b(?:top|first|last|bottom|leading|best|which|the) ({words}|\d+)\b(?! decimal)", "count"
    )
    take(
        rf"\b(?:at least|at most|more than|fewer than|less than|over|exactly) ({words}|\d+)\b",
        "bound",
    )
    take(rf"\b({words}|\d+) (?:or more|or fewer|or less)\b", "bound")
    return found


def duties(
    question: str, tree: exp.Query, catalog: Catalog, lookup: Mapping[str, tuple[str, str]]
) -> tuple[Duty, ...]:
    q = question.lower().replace("’", "'")
    s = shape(tree)
    out: list[Duty] = []

    def need(pattern: str, what: str, met: bool, unless: str | None = None) -> None:
        match = re.search(pattern, q)
        if match and not (unless and re.search(unless, q)):
            out.append(Duty(match.group(0).strip(), what, met))

    # 1. Every named value has to appear as a literal.
    for text, table, column in spans(question, lookup):
        met = any(text.lower() in t for t in s.texts)
        if column == "status":  # "Is it still pending?" and "even if cancelled" are not filters
            loose = r"\b(?:even if|every status|all statuses|regardless|including|still)\b"
            met = met or bool(re.search(loose, q))
        out.append(Duty(text, f"filter {table}.{column}", met))

    # 2. Every number has to appear, in the unit that is stored.
    for text, value, kind in _numbers(question):
        if kind == "year":
            met = any(str(int(value)) in t or str(int(value) + 1) in t for t in s.texts)
        elif kind == "money":
            met = bool({value, value * 100} & s.numbers)
        else:
            near = {value, value + 1, value - 1} if kind == "bound" else {value}
            met = bool(near & s.numbers) or s.limit == value
            met = met or any(re.search(rf"-0?{int(value)}\b", t) for t in s.texts)
            met = met or bool(re.search(r"first \w+ days", q) and any("-" in t for t in s.texts))
        out.append(Duty(text, f"use {value:g}", met))

    # 3. A month has to reach the date column.
    for i, month in enumerate(MONTHS, 1):
        if re.search(rf"\b{month}\b" if month != "may" else r"\bin may\b|\bmay (?:20|\d)", q):
            tags = (f"-{i:02d}", f"-{i % 12 + 1:02d}-01")
            met = any(tag in t for t in s.texts for tag in tags)
            out.append(Duty(month, "filter the month", met))

    # 4. The requested measure has to be computed.
    counts = "count" in s.aggregates
    quantity = "order_items.quantity" in s.columns
    money = bool({"order_items.unit_price_cents", "products.price_cents"} & s.columns)
    need(r"\b(?:average|mean)\b", "an average", "avg" in s.aggregates or "/" in s.text)
    need(r"\bpercent\w*\b|\bshare of\b", "a percentage", "100" in s.text)
    need(r"\bhow many\b|\bnumber of\b|\bcount of\b", "a count", counts or quantity)
    for noun, key in (
        (r"customers?|people|shoppers?|buyers?", "customer"),
        (r"orders?", "order"),
        (r"products?", "product"),
        (r"days|dates", "ordered_on"),
    ):
        ask = r"\b(?:how many|number of) (?:[a-z]+[ ,]+){0,4}?"
        met = any(key in c or c == "COUNT(*)" for c in s.counts)
        met = met or (key == "product" and quantity)
        need(ask + rf"(?:{noun})\b", f"a count of {key}", met, unless=r"\bunits\b|\bdollars\b")
    need(r"\b(?:distinct|different) (?:dates|days)\b", "a count of dates",
         any("ordered_on" in c for c in s.counts))  # fmt: skip
    need(r"\btotals?\b", "a total", bool({"sum", "count"} & s.aggregates))
    need(r"\b(?:units|copies|quantity)\b", "the quantity column", quantity)
    need(r"\b(?:revenue|spen[dt]|spending|dollars?|sales)\b|\$", "a price column", money,
         unless=r"\bunits\b")  # fmt: skip
    need(r"\bnames?\b", "a name column",
         any(c.endswith(".name") for c in s.columns))  # fmt: skip
    need(r"\b(?:last|latest|most recent)\b", "the latest date",
         "max" in s.aggregates or bool(s.order_first and s.order_first[1]) or s.has_rank
         or any(t[:2] in ("19", "20") for t in s.texts))  # fmt: skip
    need(r"\b(?:earliest|first ever|first completed)\b", "the first date",
         "min" in s.aggregates or s.order_first is not None or s.has_rank)  # fmt: skip
    need(r"\b(?:saturday|sunday|weekend|monday|tuesday|wednesday|thursday|friday)s?\b",
         "a weekday test", "%w" in s.text.lower())  # fmt: skip
    need(r"\b(?:every|each) (?:calendar )?year\b.*\b(?:from|through)\b", "all years present",
         bool(tree.find(exp.Having)))  # fmt: skip

    # 5. A single figure must stay a single figure.
    scalar = re.match(
        r"^(?:[^?.]*, )?(?:how many|how much|what(?:'s| is| was| were) the total)\b", q
    )
    split = re.search(r"\b(?:by|per|each|every(?! status)|which|list|names?|top|rank\w*|and)\b", q)
    if scalar and not split:
        out.append(Duty(scalar.group(0), "one figure", s.outer_groups == 0))

    # 6. A requested breakdown has to be grouped or listed.
    breakdowns: tuple[tuple[str, str | None], ...] = (
        ("month", None), ("year", None), ("category", "category"), ("city", "city"),
        ("state", "state"), ("status", "status"), ("customer", "customer_id"),
        ("product", "product_id"),
    )  # fmt: skip
    for word, target in breakdowns:
        match = re.search(rf"\b(?:by|per|for each|each) (?:calendar )?{word}\b", q)
        if match and not re.search(rf"(?:sort\w*|order\w*|ties?|break\w*)[^.,]* by {word}", q):
            if target:
                met = any(target in g for g in s.groups | ({s.text} if s.has_rank else set()))
                met = met or (word == "product" and any("name" in g for g in s.groups))
            else:
                met = any("ordered_on" in g for g in s.groups)
            listed = "GROUP BY" not in s.text and not s.aggregates  # rows are already that fine
            out.append(Duty(match.group(0), f"group by {word}", met or listed))

    # 7. A ranking has to be sorted the right way.
    need(r"\b(?:highest|largest|biggest|most) first\b|\bdescending\b", "highest first",
         bool(s.order_first and s.order_first[1]) or s.has_rank)  # fmt: skip
    need(r"\b(?:which|what|who)\b[^.?]*\b(?:most|highest|largest|biggest|fewest|lowest)\b",
         "a ranking", s.order_first is not None or s.has_rank or bool({"max", "min"} & s.aggregates),
         unless=r"\bat (?:most|least)\b")  # fmt: skip
    sort = re.search(r"\bsort(?:ed)? (?:it |them )?by (?:the )?(\w+)(?: (number|id|name))?", q)
    if sort:
        goal = {"order": "order_id", "customer": "customer", "date": "ordered_on",
               "day": "ordered_on", "city": "city", "state": "state", "month": "ordered_on",
               "price": "price", "name": "name", "category": "category"}.get(sort.group(1))  # fmt: skip
        if goal:
            met = bool(s.order_first and goal in s.order_first[0])
            out.append(Duty(sort.group(0), f"sort by {goal}", met))

    need(r"\balphabetical (?:list|order)\b|\ba to z\b|, alphabetically\b", "sort by name",
         bool(s.order_first and re.search(r"name|city|state|category", s.order_first[0])),
         unless=r"\bties?\b|\bthen\b")  # fmt: skip

    # 8. The entity in the question has to be read.
    need(r"\b(?:products?|items?)\b", "products or lines",
         bool({"products", "order_items"} & s.tables))  # fmt: skip
    need(r"\bcustomers?\b", "customers",
         bool({"orders.customer_id", "customers.customer_id", "customers.name", "customers.city",
               "customers.state"} & s.columns) or "customers" in s.tables)  # fmt: skip
    need(r"\bregistered\b|\bcustomers on file\b|\bdirectory\b", "every customer on file",
         "orders" not in s.tables, unless=r"\border(?:s|ed)?\b|\bpurchase")  # fmt: skip
    return tuple(out)
