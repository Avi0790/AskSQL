"""Train the local v5 spreadsheet intent classifier. No test files or user rows are read."""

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

# A field and an optional grouping key are identified by the browser before inference.
# Examples are synthetic English patterns. Counts of generated variants are not
# independent observations. Each class contains multiple constructions.
LESSONS = {
    "sum": [
        "add up field",
        "add field together",
        "combine all the field",
        "sum up the field column",
        "total up field",
        "what is the combined field",
        "how much field altogether",
        "how much field did we generate",
        "how much field was there",
        "what does field add up to",
        "the grand total of field",
        "field in total",
        "field combined",
        "what is our overall field",
        "how many field did we sell",
        "how much field did we sell",
        "what was the total field sold",
        "break down total field",
        "how much field was recorded",
        "add all of the field amounts",
        "combined value of all field entries",
        "the total amount of field",
        "how much field did we bring in",
        "what was the field total",
        "how much field is there across all rows",
        "how much field do we have in total",
        "how much did we make in field",
        "tally up field",
        "what is the sum of field",
        "how much field did we have",
        "how much did field amount to",
        "sum all field values",
        "how much field did we get",
        "add all field",
        "total field",
        "combine the field amounts",
    ],
    "average": [
        "on average what was field",
        "what is the average field per row",
        "compute the mean field",
        "how much field on average",
        "what did field average out to",
        "the average value of field",
        "mean value for field",
        "what is field on average",
        "average the field values",
        "what is our average field",
        "what does field average",
        "field averaged across all records",
        "what was the arithmetic mean of field",
        "take the mean of field",
        "average field",
        "what is the mean for the field column",
        "the mean amount of field",
    ],
    "minimum": [
        "smallest field value",
        "what is the lowest field",
        "how low did field go",
        "minimum observed field",
        "field at its lowest",
        "the smallest value of field",
        "the least field recorded",
        "the minimum for field",
        "the low point of field",
        "what is the smallest number in field",
        "lowest recorded value for field",
        "the bottom value of field",
        "field minimum",
        "minimum field",
        "what is the lowest entry in field",
    ],
    "maximum": [
        "largest field value",
        "what is the highest field",
        "how high did field go",
        "maximum observed field",
        "field at its highest",
        "the biggest value of field",
        "the most field recorded",
        "the maximum for field",
        "the high point of field",
        "what is the largest number in field",
        "peak field",
        "highest recorded value for field",
        "the top value of field",
        "field maximum",
        "maximum field",
        "the greatest field value",
    ],
    "distinct": [
        "how many different field are there",
        "how many unique field do we have",
        "number of different values in field",
        "count field without duplicates",
        "count each field once",
        "exclude duplicates when counting field",
        "how many distinct field appear",
        "count field only once",
        "how many separate field are listed",
        "field unique count",
        "count distinct field",
        "how many field are represented",
        "number of unique field values",
        "count field ignoring duplicates",
        "how many types of field do we have",
        "count field with no repeats",
    ],
    "count": [
        "how many rows have a field value",
        "count filled field entries",
        "how many nonempty field values",
        "number of nonblank entries in field",
        "how often is field filled in",
        "count entries with field present",
        "how many field values are filled",
        "count field values including duplicates",
        "total nonempty field cells",
        "how many rows include field",
        "count the populated field cells",
        "count nonblank field",
        "how many field entries are populated",
    ],
    "rows": [
        "how many records are in this file",
        "how many rows are there",
        "how many lines are in this sheet",
        "how big is this table in rows",
        "total number of records in the data",
        "number of rows in this dataset",
        "count every row",
        "how many observations are there",
        "what is the row count",
        "how many entries do we have",
        "how many rows are in my file",
        "how many rows are in my dataset",
        "how many records are we looking at",
        "tell me the total number of rows",
        "what is the number of records here",
        "count all records",
        "how many rows does this file have",
        "how many data points are there",
        "total records",
        "how many rows did we get",
    ],
    "most": [
        "which group led in field",
        "which group sold the most field",
        "what group accounts for the most field",
        "which group tops the list on field",
        "what group has the most field overall",
        "which group is the leader in field",
        "which group brought in the most field",
        "which group delivered the highest field",
        "group with the largest total field",
        "who came first in field by group",
        "which group wins on field",
        "which group was on top for field",
        "which group generated the biggest field",
        "top group for field",
        "what group recorded the most field",
        "which group contributed the most field",
        "which group had the highest combined field",
        "which group leads by field",
        "which group is first for field",
        "which group earned the most field",
        "which group had the greatest field",
        "name the group with the highest field",
    ],
    "least": [
        "which group lagged in field",
        "which group sold the fewest field",
        "which group accounts for the least field",
        "which group is at the bottom on field",
        "what group has the least field overall",
        "which group is the lowest in field",
        "which group brought in the least field",
        "which group delivered the lowest field",
        "group with the smallest total field",
        "who came last in field by group",
        "which group trails on field",
        "which group was at the bottom for field",
        "which group generated the smallest field",
        "bottom group for field",
        "what group recorded the least field",
        "which group contributed the fewest field",
        "which group had the lowest combined field",
        "which group trails by field",
        "which group is last for field",
        "which group earned the least field",
        "which group had the least field",
        "name the group with the lowest field",
    ],
    "clarify": [
        "how are we doing",
        "what about field",
        "show me field",
        "how is field doing",
        "what is normal for field",
        "is field good",
        "which group is best",
        "show best field",
        "tell me about group",
        "tell me about field",
        "which group needs attention",
        "give me insights on field",
        "what is a typical field",
        "what happened to field",
        "what can you say about field",
        "is this a good field",
        "how is field looking",
        "which group performed best for field",
        "how many field",
        "how did field perform",
        "compare field across group",
        "how does field compare by group",
        "can you compare field",
        "what field stands out",
        "give me field by group",
        "group versus field",
        "break down field",
        "is field above normal",
        "what is the usual field",
        "what is the best field",
        "what are my numbers",
        "which group had field",
        "how do we compare field",
        "how is group doing in field",
    ],
}
PREFIXES = [
    "",
    "",
    "please",
    "can you",
    "could you",
    "tell me",
    "show me",
    "give me",
    "i need",
    "calculate",
    "find",
    "get me",
    "work out",
    "please tell me",
    "can you tell me",
    "i want to know",
]
SUFFIXES = [
    "",
    "",
    "",
    "please",
    "in this file",
    "in the table",
    "for this sheet",
    "overall",
    "in our data",
    "here",
]
GROUPS = [
    "by group",
    "per group",
    "for each group",
    "for every group",
    "broken down by group",
    "separately for each group",
    "grouped by group",
    "split by group",
    "for each individual group",
]
LABELS = list(LESSONS)
SEED = 5719


def generate(rng):
    label = rng.choice(LABELS)
    core = rng.choice(LESSONS[label])
    if label not in {"most", "least"} and "group" not in core and rng.random() < 0.47:
        part = rng.choice(GROUPS)
        core = (core + " " + part) if rng.random() < 0.75 else (part + " " + core)
    words = (rng.choice(PREFIXES) + " " + core + " " + rng.choice(SUFFIXES)).split()
    words = [rng.choice(("is", "was", "is")) if w == "is" else w for w in words]
    return words, LABELS.index(label)


class IntentNet(nn.Module):
    def __init__(self, cfg):
        super().__init__()
        self.embeddings = Embeddings(cfg)
        self.blocks = nn.ModuleList(Block(cfg) for _ in range(cfg.layers))
        self.final_norm = nn.LayerNorm(cfg.width)
        self.choose = nn.Linear(cfg.width, len(LABELS))

    def forward(self, x):
        h = self.embeddings(x)
        for layer in self.blocks:
            h = layer(h)
        return self.choose(self.final_norm(h[torch.arange(len(x)), (x == SEP).int().argmax(1)]))


def train(out):
    torch.manual_seed(SEED)
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    rng = Random(SEED)
    steps, batch = 640, 48
    examples = [generate(rng) for _ in range(steps * batch)]
    vocab = {
        "en:" + s: i for i, s in enumerate(sorted({w for words, _ in examples for w in words}), 5)
    }
    cfg = ModelConfig(len(vocab) + 5, 40, 48, 4, 2, 96, 0.09)
    model = IntentNet(cfg)
    for name, p in model.named_parameters():
        if p.ndim == 2:
            nn.init.normal_(p, 0, 0.035)
        elif name.endswith("bias"):
            nn.init.zeros_(p)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.003, betas=(0.9, 0.97))

    def encode(rows, noise=False):
        length = max(len(words) for words, _ in rows)
        x = [
            [
                BOS,
                *[
                    vocab.get("en:" + w, 4) if not noise or rng.random() > 0.012 else 4
                    for w in words
                ],
                SEP,
            ]
            + [0] * (length - len(words))
            for words, _ in rows
        ]
        return torch.tensor(x), torch.tensor([y for _, y in rows])

    for step in range(1, steps + 1):
        x, y = encode(examples[(step - 1) * batch : step * batch], True)
        optimizer.param_groups[0]["lr"] = 0.003 * min(
            step / 32, 0.56 + 0.44 * math.cos(math.pi * step / steps)
        )
        optimizer.zero_grad(set_to_none=True)
        loss = F.cross_entropy(model(x), y, label_smoothing=0.035)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()
        if step % 160 == 0:
            print(step, round(loss.item(), 4), flush=True)
    model.eval()
    probes = [generate(rng) for _ in range(15)]
    with torch.no_grad():
        parity = model(encode(probes)[0]).softmax(-1).tolist()
    spec = {
        "settings": asdict(cfg),
        "vocab": vocab,
        "labels": [LABELS],
        "weights": {
            k: base64.b64encode(v.detach().numpy().astype("<f4").tobytes()).decode()
            for k, v in model.state_dict().items()
        },
        "params": sum(p.numel() for p in model.parameters()),
        "seed": SEED,
        "base_phrases": sum(map(len, LESSONS.values())),
        "examples": len(examples),
        "unique_examples": len({tuple(w) for w, _ in examples}),
        "parity": [[w, p] for (w, _), p in zip(probes, parity, strict=True)],
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(spec, separators=(",", ":")) + "\n")
    print({k: spec[k] for k in ("params", "base_phrases", "examples", "unique_examples")})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("experiment/intent.json"))
    train(parser.parse_args().out)
