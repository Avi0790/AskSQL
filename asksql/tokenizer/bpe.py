"""Byte pair encoding from scratch. No model, external tokenizer or text normalization."""

import json
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from itertools import pairwise
from pathlib import Path

FORMAT = "asksql-byte-bpe-v1"
SPECIAL = ("<pad>", "<bos>", "<sep>", "<eos>")
PAD, BOS, SEP, EOS = range(len(SPECIAL))
OFFSET = len(SPECIAL)
FIRST_MERGE = OFFSET + 256
Pair = tuple[int, int]
Ids = tuple[int, ...]

# An identifier or punctuation run may absorb one leading blank. Each digit
# stays separate, and the last alternative preserves every remaining byte.
PIECES = re.compile(rb" ?[A-Za-z_]+| ?[^\w\s]+|[\s\S]")


def byte_ids(piece: bytes) -> Ids:
    return tuple(OFFSET + byte for byte in piece)


def merge(ids: Ids, pair: Pair, new_id: int) -> Ids:
    """Replace all non-overlapping occurrences from the left. AAA becomes AA, A."""
    out = []
    i = 0
    while i < len(ids):
        if ids[i : i + 2] == pair:
            out.append(new_id)
            i += 2
        else:
            out.append(ids[i])
            i += 1
    return tuple(out)


class ByteBPE:
    """The ordered list of merged pairs fully specifies the learned vocabulary."""

    def __init__(self, merges: Iterable[Pair] = ()) -> None:
        self.merges = tuple(merges)
        self._ranks: dict[Pair, int] = {}
        self._cache: dict[bytes, Ids] = {}
        self._bytes = [bytes([i]) for i in range(256)]
        for new_id, pair in enumerate(self.merges, FIRST_MERGE):
            if len(pair) != 2 or any(type(i) is not int or not OFFSET <= i < new_id for i in pair):
                raise ValueError(f"Invalid merge at ID {new_id}. Use two earlier text IDs.")
            if pair in self._ranks:
                raise ValueError(f"Repeated pair at ID {new_id}.")
            left, right = pair
            self._ranks[pair] = new_id
            self._bytes.append(self.token_bytes(left) + self.token_bytes(right))

    @property
    def vocab_size(self) -> int:
        return FIRST_MERGE + len(self.merges)

    @classmethod
    def train(cls, texts: Iterable[str], vocab_size: int, min_frequency: int) -> "ByteBPE":
        """Count repeated pieces once, weighting each pair by its corpus frequency."""
        if type(vocab_size) is not int or vocab_size < FIRST_MERGE:
            raise ValueError(f"Vocabulary must allow at least {FIRST_MERGE} IDs.")
        if type(min_frequency) is not int or min_frequency < 1:
            raise ValueError("Minimum frequency must be a positive integer.")
        pieces: Counter[bytes] = Counter()
        for text in texts:
            pieces.update(PIECES.findall(text.encode("utf-8")))
        if not pieces:
            raise ValueError("Training needs at least one nonempty string.")
        words = [(byte_ids(piece), count) for piece, count in pieces.items()]
        merges: list[Pair] = []
        for new_id in range(FIRST_MERGE, vocab_size):
            counts: Counter[Pair] = Counter()
            for ids, frequency in words:
                for pair in pairwise(ids):
                    counts[pair] += frequency
            if not counts:
                break
            # In a tie the lower pair of IDs wins, independent of input order.
            best = min(counts, key=lambda p: (-counts[p], p))
            if counts[best] < min_frequency:
                break
            merges.append(best)
            words = [(merge(ids, best, new_id), n) for ids, n in words]
        return cls(merges)

    def _encode_piece(self, piece: bytes) -> Ids:
        ids = byte_ids(piece)
        while len(ids) > 1:
            # The smallest available learned ID is the earliest applicable rule.
            available = (self._ranks[p] for p in pairwise(ids) if p in self._ranks)
            rank = min(available, default=None)
            if rank is None:
                break
            ids = merge(ids, self.merges[rank - FIRST_MERGE], rank)
        return ids

    def encode(self, text: str) -> list[int]:
        """Literal text never becomes a control ID, even if it spells '<sep>'."""
        result: list[int] = []
        for piece in PIECES.findall(text.encode("utf-8")):
            ids = self._cache.get(piece)
            if ids is None:
                ids = self._encode_piece(piece)
                # Keep a bounded cache local to this tokenizer, outside the vocabulary.
                if len(self._cache) < self.vocab_size:
                    self._cache[piece] = ids
            result.extend(ids)
        return result

    def token_bytes(self, token: int) -> bytes:
        if type(token) is not int or not OFFSET <= token < OFFSET + len(self._bytes):
            raise ValueError(f"Expected a valid text token, got {token!r}.")
        return self._bytes[token - OFFSET]

    def decode(self, ids: Iterable[int]) -> str:
        # A single token can be just one byte of a multibyte character.
        return b"".join(self.token_bytes(i) for i in ids).decode("utf-8")

    def encode_prompt(self, question: str) -> list[int]:
        return [BOS, *self.encode(question), SEP]

    def encode_pair(self, question: str, sql: str) -> list[int]:
        return [*self.encode_prompt(question), *self.encode(sql), EOS]

    def decode_pair(self, ids: Sequence[int]) -> tuple[str, str]:
        """Unpack one complete, unpadded example and reject malformed boundaries."""
        if (
            len(ids) < 3
            or any(type(i) is not int for i in ids)
            or ids[0] != BOS
            or ids[-1] != EOS
            or ids.count(SEP) != 1
        ):
            raise ValueError("Expected one BOS, question, SEP, SQL and EOS sequence.")
        sep = ids.index(SEP)
        return self.decode(ids[1:sep]), self.decode(ids[sep + 1 : -1])

    def save(self, path: Path) -> None:
        model = {"format": FORMAT, "special": SPECIAL, "merges": self.merges}
        path.write_text(json.dumps(model, separators=(",", ":")) + "\n", encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> "ByteBPE":
        model = json.loads(path.read_text(encoding="utf-8"))
        if (
            not isinstance(model, dict)
            or model.get("format") != FORMAT
            or model.get("special") != list(SPECIAL)
        ):
            raise ValueError("Unknown tokenizer format or control IDs.")
        pairs = model.get("merges")
        if not isinstance(pairs, list) or any(
            not isinstance(p, list) or len(p) != 2 for p in pairs
        ):
            raise ValueError("Expected an ordered list of two-ID merges.")
        return cls((left, right) for left, right in pairs)
