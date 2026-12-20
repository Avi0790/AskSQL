"""Multi-head causal self-attention built from linear layers and tensor operations."""

import torch
from torch import nn


class CausalSelfAttention(nn.Module):
    def __init__(self, width: int, heads: int, dropout: float) -> None:
        super().__init__()
        if heads < 1 or width < 1 or width % heads:
            raise ValueError("Choose a positive width divisible by the number of heads.")
        self.heads = heads
        self.head_dim = width // heads
        self.query = nn.Linear(width, width, bias=False)
        self.key = nn.Linear(width, width, bias=False)
        self.value = nn.Linear(width, width, bias=False)
        self.out = nn.Linear(width, width, bias=False)
        self.dropout = nn.Dropout(dropout)

    def split_heads(self, x: torch.Tensor) -> torch.Tensor:
        """Exercise 1. Rearrange [B, T, C] into [B, H, T, D] where C = H * D."""
        batch, tokens, _ = x.shape
        # Split each token's features into H groups of D, keeping token order.
        grouped = x.reshape(batch, tokens, self.heads, self.head_dim)
        # Move heads before tokens so each head sees the full sequence.
        return grouped.transpose(1, 2)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """Exercise 2. Combine only current and past values. Return [B, T, C]."""
        batch, tokens, width = x.shape
        # Each head gets a query, key and value per token, all [B, H, T, D].
        q = self.split_heads(self.query(x))
        k = self.split_heads(self.key(x))
        v = self.split_heads(self.value(x))

        # Row i scores the keys at every position j. Divide by the square root of the head width.
        scores = (q @ k.transpose(-2, -1)) / (self.head_dim**0.5)
        # Only columns strictly after i are hidden. Every token can see itself.
        future = torch.ones(tokens, tokens, dtype=torch.bool, device=x.device).triu(1)
        scores = scores.masked_fill(future, float("-inf"))
        weights = scores.softmax(dim=-1)

        # Mix visible values, then put each token's heads back side by side.
        context = self.dropout(weights) @ v
        merged = context.transpose(1, 2).reshape(batch, tokens, width)
        return self.out(merged)
