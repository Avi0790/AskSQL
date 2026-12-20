"""Load all adjustable settings from the repository's config.yaml."""

from dataclasses import dataclass
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Promotion:
    month: str
    bulk_units: int
    repeat_orders: int
    different_buyers: int


@dataclass(frozen=True)
class Questions:
    top_n: list[int]
    repeat_minimum: list[int]
    basket_dollars: list[int]
    basket_step: int
    ranking_min_months: int


@dataclass(frozen=True)
class Settings:
    seed: int
    customers: int
    products: int
    orders: int
    pairs: int
    first_year: int
    last_year: int
    inactive_fraction: float
    status_weights: dict[str, int]
    month_weights: list[int]
    max_lines: int
    max_quantity: int
    checkout_percentages: list[int]
    promotion: Promotion
    questions: Questions

    def __post_init__(self) -> None:
        if not 0 <= self.inactive_fraction < 1:
            raise ValueError("inactive_fraction must be at least zero and below one.")
        if not 1 <= self.max_lines <= self.products or self.max_quantity < 1:
            raise ValueError("Invalid basket sizes.")
        if not self.checkout_percentages or not all(
            0 < n <= 100 for n in self.checkout_percentages
        ):
            raise ValueError("Checkout percentages must be between 1 and 100.")
        if len(self.month_weights) != 12 or min(self.month_weights) < 1:
            raise ValueError("Specify twelve positive month weights.")
        if (
            set(self.status_weights) != {"pending", "completed", "cancelled"}
            or min(self.status_weights.values()) < 1
        ):
            raise ValueError("Provide positive weights for the three supported statuses.")
        q = self.questions
        if not 1 <= q.ranking_min_months <= (self.last_year - self.first_year + 1) * 12:
            raise ValueError("Regional ranking windows must fit the store calendar.")
        for bounds, required in ((q.top_n, 3), (q.repeat_minimum, 2)):
            if not 2 <= bounds[0] <= required <= bounds[1] <= 10:
                raise ValueError("Count ranges must be within 2 to 10 and include the examples.")
        if q.basket_step < 1 or not 0 <= q.basket_dollars[0] <= q.basket_dollars[1]:
            raise ValueError("Invalid basket price range.")


@dataclass(frozen=True)
class SplitSettings:
    structure_families: list[str]
    validation_wordings: int
    test_wordings: int
    human_target: int

    def __post_init__(self) -> None:
        if not self.structure_families or len(self.structure_families) != len(
            set(self.structure_families)
        ):
            raise ValueError("Choose distinct families for the structure test.")
        if min(self.validation_wordings, self.test_wordings, self.human_target) < 1:
            raise ValueError("Holdout counts must be positive.")


def load_split_settings() -> SplitSettings:
    values = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    return SplitSettings(**values["splits"])


def load_settings() -> Settings:
    values = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    # Downstream settings must not alter the original data run record.
    values.pop("splits")
    values.pop("tokenizer")
    values.pop("model")
    for section in ("training", "experiment", "benchmark"):
        values.pop(section, None)
    values["promotion"] = Promotion(**values["promotion"])
    values["questions"] = Questions(**values["questions"])
    return Settings(**values)


@dataclass(frozen=True)
class TokenizerSettings:
    vocab_size: int
    min_frequency: int


def load_tokenizer_settings() -> TokenizerSettings:
    values = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    return TokenizerSettings(**values["tokenizer"])
