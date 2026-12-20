"""Dimensions for the decoder. All run settings live in config.yaml."""

from dataclasses import dataclass

import yaml

from asksql.data.config import ROOT


@dataclass(frozen=True)
class ModelConfig:
    vocab_size: int
    context_length: int
    width: int
    heads: int
    layers: int
    mlp_width: int
    dropout: float

    def __post_init__(self) -> None:
        sizes = (
            self.vocab_size,
            self.context_length,
            self.width,
            self.heads,
            self.layers,
            self.mlp_width,
        )
        if any(type(size) is not int or size < 1 for size in sizes):
            raise ValueError("Model dimensions must be positive integers.")
        if self.width % self.heads:
            raise ValueError("The width must divide evenly across the heads.")
        if not 0 <= self.dropout < 1:
            raise ValueError("Dropout must be in [0, 1).")


def load_model_config(vocab_size: int) -> ModelConfig:
    values = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    return ModelConfig(vocab_size=vocab_size, **values["model"])
