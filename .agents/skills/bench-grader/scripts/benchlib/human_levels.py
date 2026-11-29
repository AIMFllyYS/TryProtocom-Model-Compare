"""人工预览的 0–10 档（11 级）可量化评分细则。

数组下标 0..10 对应 0..10 分，0 分为真正的失效/缺失零分档。
未重评的旧 0–3 分仍沿用原 rubric 锚点与除以 3 计分，Agent 仍读原来的 4 条锚点。
"""
from __future__ import annotations

import json
from functools import lru_cache

from .common import SKILL_ROOT

LEVELS_PATH = SKILL_ROOT / "config" / "human-levels.json"
HUMAN_LEVEL_COUNT = 11


@lru_cache(maxsize=1)
def load_levels() -> dict:
    if not LEVELS_PATH.exists():
        return {}
    data = json.loads(LEVELS_PATH.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def levels_for(item: dict) -> list[str]:
    if item.get("method") != "human":
        return []
    hit = load_levels().get(item.get("id"))
    if isinstance(hit, list) and len(hit) == HUMAN_LEVEL_COUNT and all(isinstance(x, str) and x.strip() for x in hit):
        return list(hit)
    return []
