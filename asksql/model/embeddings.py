"""Turn each integer ID and its position into a vector of the same width."""

import torch
from torch import Tensor, nn

from asksql.tokenizer import PAD

from .config import ModelConfig


class Embeddings(nn.Module):
    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.token = nn.Embedding(cfg.vocab_size, cfg.width, padding_idx=PAD)
        self.position = nn.Embedding(cfg.context_length, cfg.width)
        self.dropout = nn.Dropout(cfg.dropout)

    def forward(self, ids: Tensor) -> Tensor:
        """Convert [batch, time] IDs into [batch, time, width] vectors."""
        if ids.ndim != 2 or ids.dtype != torch.long:
            raise ValueError("Expected a [batch, time] tensor of torch.long token IDs.")
        time = ids.size(1)
        if not 1 <= time <= self.position.num_embeddings:
            raise ValueError(f"Expected 1 to {self.position.num_embeddings} tokens.")
        positions = torch.arange(time, device=ids.device)
        # Each example uses positions 0 to time - 1. PyTorch adds [T, C] to each row.
        x = self.token(ids) + self.position(positions)
        return self.dropout(x)
