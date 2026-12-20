"""Learn separate distributions for a measure, grouping and sort direction on CPU.

The lesson generator uses abstract placeholders. It never reads the evaluation sets,
the store, or the original decoder's predicted answers.
"""

import argparse
import base64
import json
import math
from dataclasses import asdict
from pathlib import Path
from random import Random

import torch
from torch import nn
from torch.nn import functional as F

from .model.block import Block
from .model.config import ModelConfig
from .model.embeddings import Embeddings
from .tokenizer import BOS, SEP

SEED = 4377
MEASURE = {
    "revenue": "revenue|sales dollars|sales|total sales|dollar sales|spend|dollars earned|revenue usd|money earned|sales amount|dollars|gross sales|money brought|sales value|turnover|income|highest revenue|total money|dollar totals|takings",
    "orders": "orders|number orders|order count|distinct order count|orders placed|number distinct orders|transactions|receipts|purchases|how many orders|order volume|order totals count",
    "units": "units|units sold|number units|how many units|volume units|total units|pieces sold|items sold|units bought|sales quantity|quantity sold",
    "customers": "distinct customers|customers|customer count|distinct customer count|number customers|how many distinct customers|unique buyers|people bought|customers reached|different customers|distinct shoppers",
    "products": "products|product count|distinct products|number distinct products|product variety|different products|how many products|products sold|distinct product names",
}
GROUP = {
    "month": "month|months|calendar month|monthly|each month|month month",
    "date": "date|days|calendar days|day|daily|calendar date|selling days|sale date",
    "year": "year|years|yearly|annual|annually|calendar year",
    "state": "state|state code|states|home state",
    "city": "city|cities|town|hometown",
    "category": "category|categories|product category|product categories|department",
    "product": "product|products|item|product name|product names",
    "customer": "customer|customers|customer id|buyer|shopper|account|customer name",
    "status": "status|statuses|order status",
    "none": "overall|altogether|total|storewide|all",
}
ORDER = {
    "normal": "|break down|compare|report|calculate|group|total|give|grouped|how many|summarize|",
    "high": "rank top vxn|top vxn|best vxn|leading vxn|highest vxn|vxn best|vxn highest|vxn largest|rank vxn|top|leading|first vxn|vxn biggest|greatest|most|biggest|highest|best",
    "low": "lowest vxn|bottom vxn|fewest vxn|least vxn|smallest vxn|vxn lowest|vxn slowest|worst|fewest|bottom|lowest|least|smallest|quietest|slowest",
}
# The entire cartesian product for each of these pairs is excluded.
HELD = {("city", "units"), ("category", "orders"), ("month", "customers"), ("date", "products")}
HELD.update({("state", "products"), ("year", "orders")})
LABELS = [list(v) for v in (MEASURE, GROUP, ORDER)]
FILTERS = [
    "vxperiod",
    "vxperiod",
    "vxday",
    "vxstate",
    "vxcity vxstate",
    "vxstatus",
    "vxproduct",
    "vxcategory",
    "vxperson",
    "vxcategory vxstate",
    "vxperiod through vxperiod",
]
FILLER = [
    "store",
    "include totals",
    "each",
    "overall",
    "sales report",
    "all",
    "during",
    "only",
    "display",
    "sorted",
    "including",
    "based",
    "number",
    "total",
    "our",
    "alphabetically",
    "ever",
    "count",
    "include",
    "descending",
    "chronological order",
    "aggregate",
]


def example(rng: Random, partial: bool = False) -> tuple[list[str], list[int]]:
    while True:
        m, g, s = (rng.choice(labels) for labels in LABELS)
        if (g, m) not in HELD and not (m == g + "s" or (g == "none" and s != "normal")):
            break

    def phrase(values: dict[str, str], key: str) -> str:
        return rng.choice(values[key].split("|"))

    what, group, sort = phrase(MEASURE, m), phrase(GROUP, g), phrase(ORDER, s)
    # On partial lessons, hide one concept and omit only its loss. This reduces
    # reliance on correlations between specific measures and grouping words.
    hide = rng.choice([0, 1]) if partial and rng.random() < 0.34 else -1
    if hide == 0:
        what = rng.choice(["value", "metric", "aggregate", ""])
    if hide == 1:
        group = rng.choice(["group", "dimension", "segment", ""])
    if s == "normal":
        forms = [
            f"{sort} {what} per {group}",
            f"{sort} {group} {what}",
            f"{what} each {group}",
            f"{group} {what}",
            f"{sort} {what} {group}",
            f"{what} grouped {group}",
        ]
    else:
        forms = [
            f"{sort} {group} {what}",
            f"{group} {sort} {what}",
            f"{what} {sort} {group}",
            f"{sort} {group} measured {what}",
            f"{sort} {group} based {what}",
        ]
    if g == "none":
        forms = [what, what, f"{group} {what}", f"{what} {group}"]
    parts = rng.choice(forms).split()
    for _ in range(rng.randint(0, 3)):
        parts.insert(rng.randint(0, len(parts)), rng.choice(FILTERS))
    if rng.random() < 0.42:
        parts.insert(rng.randint(0, len(parts)), rng.choice(FILLER))
    seq = " ".join(parts).split()
    return seq, [
        -100 if i == hide else k.index(v)
        for i, (k, v) in enumerate(zip(LABELS, (m, g, s), strict=True))
    ]


class Composer(nn.Module):
    def __init__(self, cfg: ModelConfig):
        super().__init__()
        self.embeddings = Embeddings(cfg)
        self.blocks = nn.ModuleList(Block(cfg) for _ in range(cfg.layers))
        self.final_norm = nn.LayerNorm(cfg.width)
        self.choose = nn.Linear(cfg.width, sum(map(len, LABELS)))

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, ...]:
        h = self.embeddings(x)
        for layer in self.blocks:
            h = layer(h)
        last = self.final_norm(h[torch.arange(len(x)), (x == SEP).int().argmax(1)])
        return self.choose(last).split(list(map(len, LABELS)), dim=-1)


def train(dest: Path, steps: int = 1300) -> None:
    rng = Random(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(3)
    batch = 64
    samples = [example(rng, True) for _ in range(batch * steps)]
    val = [example(rng) for _ in range(512)]
    vocab = {
        "en:" + w: i
        for i, w in enumerate(sorted({w for parts, _ in samples for w in parts}), start=5)
    }
    cfg = ModelConfig(len(vocab) + 5, 64, 64, 4, 2, 160, 0.08)
    model = Composer(cfg)
    for name, p in model.named_parameters():
        if p.ndim == 2:
            nn.init.normal_(p, 0, 0.035)
        elif name.endswith("bias"):
            nn.init.zeros_(p)
    opt = torch.optim.AdamW(model.parameters(), lr=0.0026, betas=(0.9, 0.97), weight_decay=0.014)

    def pack(rows: list, noise: bool = False) -> tuple[torch.Tensor, torch.Tensor]:
        n = max(len(parts) for parts, _ in rows)
        seqs = [
            [
                BOS,
                *[
                    vocab.get("en:" + w, 4) if not noise or rng.random() > 0.015 else 4
                    for w in parts
                ],
                SEP,
            ]
            + [0] * (n - len(parts))
            for parts, _ in rows
        ]
        return torch.tensor(seqs), torch.tensor([lab for _, lab in rows])

    vx, vy = pack(val)
    curve = []
    for step in range(1, steps + 1):
        x, y = pack(samples[(step - 1) * batch : step * batch], True)
        opt.param_groups[0]["lr"] = 0.0026 * min(
            step / 55, 0.54 + 0.46 * math.cos(math.pi * step / steps)
        )
        opt.zero_grad(set_to_none=True)
        scores = model(x)
        loss = torch.stack(
            [F.cross_entropy(out, y[:, i], label_smoothing=0.035) for i, out in enumerate(scores)]
        ).sum()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1)
        opt.step()
        if step % 200 == 0 or step == steps:
            model.eval()
            with torch.no_grad():
                correct = torch.stack(
                    [z.argmax(-1) == vy[:, i] for i, z in enumerate(model(vx))], dim=1
                )
                report = {
                    "step": step,
                    "loss": round(loss.item(), 5),
                    "joint": int(correct.all(1).sum()),
                    "per_head": correct.sum(0).tolist(),
                }
            curve.append(report)
            print(report, flush=True)
            model.train()
    params = sum(p.numel() for p in model.parameters())
    weights = {
        k: base64.b64encode(v.detach().numpy().astype("<f4").tobytes()).decode()
        for k, v in model.state_dict().items()
    }
    bundle = {
        "settings": asdict(cfg),
        "weights": weights,
        "vocab": vocab,
        "labels": LABELS,
        "params": params,
    }
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "composer.json").write_text(json.dumps(bundle, separators=(",", ":")) + "\n")
    model.eval()
    with torch.no_grad():
        parity = [z.softmax(-1).tolist() for z in model(vx[:12])]
    record = {
        "seed": SEED,
        "steps": steps,
        "batch": batch,
        "sampled_questions": len(samples),
        "validation_size": len(val),
        "history": curve,
        "parameters": params,
        "excluded_pairs": sorted(HELD),
        "targets": LABELS,
        "test_inputs": [s for s, _ in val[:12]],
        "predictions": parity,
    }
    (dest / "training.json").write_text(json.dumps(record, indent=2) + "\n")
    print("Parameters", params, "training examples", len(samples))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("experiment"))
    train(parser.parse_args().out)
