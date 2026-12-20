"""One transformer block with normalization before each branch."""

from torch import Tensor, nn

from .attention import CausalSelfAttention
from .config import ModelConfig


class MLP(nn.Module):
    """Process each token independently. Expand the features, then project back."""

    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.expand = nn.Linear(cfg.width, cfg.mlp_width)
        self.activation = nn.GELU()
        self.contract = nn.Linear(cfg.mlp_width, cfg.width)
        self.dropout = nn.Dropout(cfg.dropout)

    def forward(self, x: Tensor) -> Tensor:
        hidden = self.activation(self.expand(x))
        return self.dropout(self.contract(hidden))


class Block(nn.Module):
    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.norm1 = nn.LayerNorm(cfg.width)
        self.attention = CausalSelfAttention(cfg.width, cfg.heads, cfg.dropout)
        self.norm2 = nn.LayerNorm(cfg.width)
        self.mlp = MLP(cfg)

    def forward(self, x: Tensor) -> Tensor:
        """Exercise 3. Two pre-norm residual updates. Shape stays [B, T, C]."""
        # Attention reads earlier tokens and adds context to each token's features.
        x = x + self.attention(self.norm1(x))
        # The MLP processes each updated token independently.
        x = x + self.mlp(self.norm2(x))
        return x
