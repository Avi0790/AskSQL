"""Parse one SELECT, enforce the policy on its tree, and return the SQL that will run."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.qualify import qualify
from sqlglot.optimizer.scope import Scope, traverse_scope

from .catalog import Access, Catalog, Policy

DIALECT = "sqlite"
Base = tuple[str, str]
MAX_BYTES = 8192
MAX_NODES = 1500


class Code(StrEnum):
    SYNTAX = "syntax"
    NOT_SELECT = "not_select"
    TOO_LARGE = "too_large"
    FORBIDDEN = "forbidden_node"
    FUNCTION = "function"
    UNKNOWN_TABLE = "unknown_table"
    UNKNOWN_COLUMN = "unknown_column"
    DENIED = "denied_column"
    MASKED_USE = "masked_use"
    CARTESIAN = "cartesian_join"


class GuardError(ValueError):
    def __init__(self, code: Code, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Guarded:
    tree: exp.Query  # checked, fully qualified, before row rules. Forks edit this one.
    sql: str  # the exact text that is executed
    masked: tuple[bool, ...]
    reads: frozenset[Base]


# An allowlist. A node type added by a later sqlglot release is refused until reviewed.
NODES: tuple[type[exp.Expr], ...] = (
    exp.Select, exp.From, exp.Join, exp.Table, exp.TableAlias, exp.Alias, exp.Column,
    exp.Identifier, exp.Literal, exp.Null, exp.Boolean, exp.Star, exp.Where, exp.Group,
    exp.Having, exp.Order, exp.Ordered, exp.Limit, exp.Offset, exp.Distinct, exp.Subquery,
    exp.Paren, exp.And, exp.Or, exp.Not, exp.EQ, exp.NEQ, exp.GT, exp.GTE, exp.LT, exp.LTE,
    exp.Is, exp.In, exp.Between, exp.Like, exp.Exists, exp.Add, exp.Sub, exp.Mul, exp.Div,
    exp.Mod, exp.Neg, exp.Case, exp.If, exp.Cast, exp.DataType, exp.Collate, exp.With,
    exp.CTE, exp.Union, exp.Intersect, exp.Except, exp.Window, exp.WindowSpec, exp.Var,
    exp.Tuple, exp.DPipe,
)  # fmt: skip
FUNCTIONS: tuple[type[exp.Expr], ...] = (
    exp.Count, exp.Sum, exp.Avg, exp.Min, exp.Max, exp.Round, exp.Abs, exp.Coalesce,
    exp.Nullif, exp.Lower, exp.Upper, exp.Length, exp.Substring, exp.RowNumber, exp.Rank,
    exp.DenseRank, exp.TimeToStr, exp.TsOrDsToTimestamp, exp.TsOrDsToDate, exp.Date,
)  # fmt: skip
NAMED = {"total"}


def parse(sql: str) -> exp.Query:
    if len(sql.encode()) > MAX_BYTES or "\0" in sql:
        raise GuardError(Code.TOO_LARGE, f"Use one SELECT of at most {MAX_BYTES} bytes.")
    try:
        trees = [t for t in sqlglot.parse(sql, dialect=DIALECT) if t is not None]
    except (SqlglotError, RecursionError) as err:
        raise GuardError(Code.SYNTAX, str(err).split("\n")[0][:200]) from err
    if len(trees) != 1 or not isinstance(trees[0], exp.Select | exp.SetOperation):
        raise GuardError(Code.NOT_SELECT, "Only a single SELECT can run.")
    return trees[0]


def check_nodes(tree: exp.Expr) -> None:
    for count, node in enumerate(tree.walk()):
        if count > MAX_NODES:
            raise GuardError(Code.TOO_LARGE, "The query has too many parts.")
        if isinstance(node, exp.With) and node.args.get("recursive"):
            raise GuardError(Code.FORBIDDEN, "Recursive queries are not allowed.")
        if isinstance(node, NODES) or isinstance(node, FUNCTIONS):
            continue
        if isinstance(node, exp.Anonymous) and node.name.lower() in NAMED:
            continue
        if isinstance(node, exp.Func):
            raise GuardError(
                Code.FUNCTION, f"The function {node.sql(DIALECT)[:60]} is not allowed."
            )
        raise GuardError(Code.FORBIDDEN, f"{type(node).__name__} is not allowed.")


def _query(scope: Scope) -> exp.Query:
    if not isinstance(scope.expression, exp.Query):
        raise GuardError(Code.FORBIDDEN, "Only SELECT queries can be nested.")
    return scope.expression


class Lineage:
    """Follow every column to stored tables. Anything untraceable is refused."""

    def __init__(self, tree: exp.Query) -> None:
        self.scopes = traverse_scope(tree)
        self.home: dict[int, Scope] = {}
        for scope in self.scopes:  # inner scopes come first
            for column in scope.columns:
                self.home.setdefault(id(column), scope)

    def base(self, column: exp.Column) -> set[Base]:
        scope = self.home.get(id(column))
        if scope is not None and not column.table:  # ORDER BY an output alias
            return self.output(scope, column.name)
        while scope is not None:
            source = scope.sources.get(column.table)
            if isinstance(source, exp.Table):
                return {(source.name, column.name)}
            if isinstance(source, Scope):
                return self.output(source, column.name)
            scope = scope.parent
        raise GuardError(Code.UNKNOWN_COLUMN, f"Cannot trace {column.sql(DIALECT)[:60]}.")

    def visible(self, node: exp.Expr) -> set[Base]:
        """Columns whose values can reach the output. A count reveals no value."""
        found: set[Base] = set()
        for column in node.find_all(exp.Column):
            count = column.find_ancestor(exp.Count)
            inside = count is not None and any(count is n for n in node.walk())
            if not inside:
                found |= self.base(column)
        return found

    def outputs(self, scope: Scope) -> list[set[Base]]:
        if scope.set_operation_scopes:
            parts = [self.outputs(part) for part in scope.set_operation_scopes]
            return [set[Base]().union(*group) for group in zip(*parts, strict=True)]
        return [self.visible(item) for item in _query(scope).selects]

    def output(self, scope: Scope, name: str) -> set[Base]:
        names = _query(scope).named_selects
        if name not in names:
            raise GuardError(Code.UNKNOWN_COLUMN, f"Cannot trace the column {name[:60]}.")
        return self.outputs(scope)[names.index(name)]


def _harmless(column: exp.Column) -> bool:
    """Masked values may be counted, grouped, compared for equality or shown as a mask."""
    node: exp.Expr = column
    while node.parent is not None:
        parent = node.parent
        if isinstance(parent, exp.EQ):
            other = parent.expression if parent.this is node else parent.this
            return isinstance(other, exp.Literal)
        if isinstance(parent, exp.Count):
            return True
        if isinstance(parent, exp.Group):
            return isinstance(node, exp.Column)
        if isinstance(parent, exp.Select):
            return node.arg_key == "expressions"
        if isinstance(parent, exp.Distinct | exp.Alias | exp.Paren):
            node = parent
            continue
        return False
    return False


def _check_joins(tree: exp.Expr) -> None:
    for select in tree.find_all(exp.Select):
        for join in select.args.get("joins") or []:
            if not join.args.get("on") and not join.args.get("using"):
                raise GuardError(Code.CARTESIAN, "Every join needs a condition.")
            on = join.args.get("on")
            if on is not None and not any(
                isinstance(eq.this, exp.Column | exp.Coalesce)
                and isinstance(eq.expression, exp.Column | exp.Coalesce)
                for eq in on.find_all(exp.EQ)
            ):
                raise GuardError(Code.CARTESIAN, "Join tables on matching columns.")


def _scoped(tree: exp.Query, policy: Policy) -> exp.Query:
    """Replace each protected table with a filtered subquery, so OR cannot escape it."""
    result = tree.copy()
    for table in list(result.find_all(exp.Table)):
        rule = policy.row_rules.get(table.name)
        if rule is None or any(table.name == cte.alias for cte in result.find_all(exp.CTE)):
            continue
        predicate = sqlglot.parse_one(rule, dialect=DIALECT)
        for slot in list(predicate.find_all(exp.Placeholder)):
            slot.replace(exp.Literal.string(policy.tenant or ""))
        inner = exp.select("*").from_(exp.to_table(table.name)).where(predicate)
        table.replace(inner.subquery(table.alias_or_name))
    return result


def _capped(tree: exp.Query, rows: int) -> exp.Query:
    """Ask for one row beyond the cap so truncation is always visible."""
    limit = tree.args.get("limit")
    size = limit.expression if limit is not None else None
    if isinstance(size, exp.Literal) and not size.is_string and int(size.this) <= rows:
        return tree
    if limit is not None and not isinstance(size, exp.Literal):
        raise GuardError(Code.FORBIDDEN, "LIMIT must be a plain number.")
    return tree.limit(rows + 1)


def guard(source: str | exp.Query, catalog: Catalog, policy: Policy) -> Guarded:
    tree = parse(source) if isinstance(source, str) else source.copy()
    check_nodes(tree)
    names = {cte.alias for cte in tree.find_all(exp.CTE)}
    known = {t.name for t in catalog.tables}
    if names & known:
        raise GuardError(Code.FORBIDDEN, "A CTE may not reuse a table name.")
    for table in tree.find_all(exp.Table):
        if table.db or table.catalog or (table.name not in known and table.name not in names):
            raise GuardError(Code.UNKNOWN_TABLE, f"Unknown table {table.sql(DIALECT)[:60]}.")
    try:
        tree = qualify(
            tree, schema=dict(catalog.schema()), dialect=DIALECT, validate_qualify_columns=True
        )
    except (SqlglotError, RecursionError) as err:
        raise GuardError(Code.UNKNOWN_COLUMN, str(err).split("\n")[0][:200]) from err
    _check_joins(tree)
    lineage = Lineage(tree)
    reads: set[Base] = set()
    for scope in lineage.scopes:
        for column in scope.columns:
            bases = lineage.base(column)
            reads |= bases
            for table_name, name in bases:
                rule = policy.access(table_name, name)
                if rule is Access.DENY:
                    raise GuardError(Code.DENIED, f"{table_name}.{name} is not available to you.")
                if rule is Access.MASK and not _harmless(column):
                    raise GuardError(
                        Code.MASKED_USE,
                        f"{table_name}.{name} is masked. It can be counted, grouped or "
                        "matched exactly, but not sorted, searched or joined on.",
                    )
        # ORDER BY can name an output alias, which is not a column of any table.
        order = scope.expression.args.get("order")
        for column in order.find_all(exp.Column) if order is not None else ():
            if not column.table and any(
                policy.access(*b) is Access.MASK for b in lineage.output(scope, column.name)
            ):
                raise GuardError(Code.MASKED_USE, "Masked values cannot be sorted.")
    masked = tuple(
        any(policy.access(*b) is Access.MASK for b in group)
        for group in lineage.outputs(lineage.scopes[-1])
    )
    final = _capped(_scoped(tree, policy), policy.max_rows)
    return Guarded(tree, final.sql(dialect=DIALECT), masked, frozenset(reads))


def seal(tree: exp.Query, policy: Policy, checked: Guarded) -> Guarded:
    """Apply row rules and the cap to a host-made edit of an already checked tree."""
    final = _capped(_scoped(tree, policy), policy.max_rows)
    return Guarded(tree, final.sql(dialect=DIALECT), checked.masked, checked.reads)
