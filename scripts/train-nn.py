#!/usr/bin/env python3
"""
VRAM-Resident RTX 4090 PyTorch Trainer (+ Portable NumPy Fallback) for Ububall Neural CPU.

Reads UBNN binary shards written by `scripts/nn-generate.cjs` (a single `manifest.json`, or the
`manifest_t*.json` files of a Cloud Batch task array, with `.bin` or `.bin.zst` shards), applies
vertical rink reflection augmentation, trains the active UBNN format, and exports little-endian
float16 `UBNN` weights:
  - v4 (`--format 4`, default for `unified-v4`): Unified Entity + 4-Head Cross-Attention + Cached
    Rules v6 network (`U=64, L=56, R=88, He=64, Ht=192`, 32-byte header, 40 tensors, 206,282 params /
    402.93 KiB), discounted by real physics seconds (`gamma=0.96`/s) with 4-logit `[score, concede,
    draw, winMatch]` value supervision, written to `web/assets/ububall-net.bin`.
  - v3 (`--format 3`): legacy flat 16-slot Custom MLP (944 inputs, 48 policy outputs, 24-byte header).
  - v2 (`--format 2`): legacy 3v3 specialist MLP (315 inputs, 18 policy outputs, 16-byte header).

Automatically falls back to a vectorized NumPy AdamW trainer when PyTorch is not installed so
CI and CPU-only environments can verify the exact same binary export pipeline end-to-end.
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import struct
import subprocess
import time
from pathlib import Path
import numpy as np

NN_MAGIC = b"UBNN"
VALUE_DIM = 3

# UBNN v2: standard 3v3 specialists.
V2_SKATER_FLOATS = 47
V2_BALL_START = 6 * V2_SKATER_FLOATS
V2_MATCH_START = V2_BALL_START + 17
V2_INPUT_DIM = V2_MATCH_START + 16
V2_POLICY_DIM = 18
Y_FLIP_OBS_V2 = [
    *(i * V2_SKATER_FLOATS + k for i in range(6) for k in (1, 3, 4)),
    *(V2_BALL_START + k for k in (1, 3, 4, 16)),
]
Y_FLIP_POL_V2 = [1, 3, 7, 9, 13, 15]

# UBNN v3: custom games, eight ranked slots a side.
V3_SLOTS = 8
V3_SKATER_FLOATS = 52
V3_BALL_START = 2 * V3_SLOTS * V3_SKATER_FLOATS  # 832
V3_INPUT_DIM = 944
V3_POLICY_DIM = 48
CAP_ALL_FAMILIES = 0x1F
Y_FLIP_OBS_V3 = [
    3, 5, 6, 45, 47, 55, 57, 58, 97, 99, 107, 109, 110, 149, 151, 159, 161, 162, 201, 203,
    211, 213, 214, 253, 255, 263, 265, 266, 305, 307, 315, 317, 318, 357, 359, 367, 369, 370,
    409, 411, 419, 421, 422, 461, 463, 471, 473, 474, 513, 515, 523, 525, 526, 565, 567, 575,
    577, 578, 617, 619, 627, 629, 630, 669, 671, 679, 681, 682, 721, 723, 731, 733, 734, 773,
    775, 783, 785, 786, 825, 827, 833, 835, 836, 843, 845, 849, 856, 860, 879,
]
Y_FLIP_POL_V3 = [1, 3, 7, 9, 13, 15, 19, 21, 25, 27, 31, 33, 37, 39, 43, 45]

# UBNN v4: Unified entity + 4-head cross-attention + cached Rules v6 network.
V4_SLOTS = 8
V4_UBU_DIM = 64
V4_LIVE_DIM = 56
V4_RULES_DIM = 88
V4_LIVE_START = 2 * V4_SLOTS * V4_UBU_DIM  # 1024
V4_RULES_START = V4_LIVE_START + V4_LIVE_DIM  # 1080
V4_INPUT_DIM = V4_RULES_START + V4_RULES_DIM  # 1168
V4_POLICY_PER_UBU = 6
V4_POLICY_DIM = V4_SLOTS * V4_POLICY_PER_UBU  # 48
V4_VALUE_DIM = 4
V4_HEADS = 4
V4_TRUNK_BLOCKS = 2
Y_FLIP_UBU_V4 = [7, 9, 10, 12, 14, 18, 20, 27]
Y_FLIP_LIVE_V4 = [1, 3, 4, 11, 13, 18, 24, 28, 46]
Y_FLIP_OBS_V4 = [
    *(s * V4_UBU_DIM + k for s in range(2 * V4_SLOTS) for k in Y_FLIP_UBU_V4),
    *(V4_LIVE_START + k for k in Y_FLIP_LIVE_V4),
]
Y_FLIP_POL_V4 = Y_FLIP_POL_V3

# Active layout globals configured from shard manifest.
NN_FORMAT = 4
SLOTS = V4_SLOTS
SKATER_FLOATS = V4_UBU_DIM
BALL_START = V4_LIVE_START
MATCH_START = V2_MATCH_START
INPUT_DIM = V4_INPUT_DIM
POLICY_DIM = V4_POLICY_DIM
NEXT_GOAL = INPUT_DIM + POLICY_DIM
TURNS_TO_GOAL = NEXT_GOAL + 1
MATCH_OUTCOME_COL = NEXT_GOAL + 2
RULE_DIST_COL = NEXT_GOAL + 3
ROW_FLOATS = NEXT_GOAL + 4
Y_FLIP_OBS = Y_FLIP_OBS_V4
Y_FLIP_POL = Y_FLIP_POL_V4


def configure_format(fmt: int) -> None:
    global NN_FORMAT, SLOTS, SKATER_FLOATS, BALL_START, INPUT_DIM, POLICY_DIM
    global NEXT_GOAL, TURNS_TO_GOAL, MATCH_OUTCOME_COL, RULE_DIST_COL, ROW_FLOATS, Y_FLIP_OBS, Y_FLIP_POL
    if fmt == 2:
        NN_FORMAT, SLOTS, SKATER_FLOATS, BALL_START = 2, 3, V2_SKATER_FLOATS, V2_BALL_START
        INPUT_DIM, POLICY_DIM, Y_FLIP_OBS, Y_FLIP_POL = V2_INPUT_DIM, V2_POLICY_DIM, Y_FLIP_OBS_V2, Y_FLIP_POL_V2
        NEXT_GOAL = INPUT_DIM + POLICY_DIM
        TURNS_TO_GOAL = NEXT_GOAL + 1
        ROW_FLOATS = TURNS_TO_GOAL + 1
    elif fmt == 3:
        NN_FORMAT, SLOTS, SKATER_FLOATS, BALL_START = 3, V3_SLOTS, V3_SKATER_FLOATS, V3_BALL_START
        INPUT_DIM, POLICY_DIM, Y_FLIP_OBS, Y_FLIP_POL = V3_INPUT_DIM, V3_POLICY_DIM, Y_FLIP_OBS_V3, Y_FLIP_POL_V3
        NEXT_GOAL = INPUT_DIM + POLICY_DIM
        TURNS_TO_GOAL = NEXT_GOAL + 1
        ROW_FLOATS = TURNS_TO_GOAL + 1
    elif fmt == 4:
        NN_FORMAT, SLOTS, SKATER_FLOATS, BALL_START = 4, V4_SLOTS, V4_UBU_DIM, V4_LIVE_START
        INPUT_DIM, POLICY_DIM, Y_FLIP_OBS, Y_FLIP_POL = V4_INPUT_DIM, V4_POLICY_DIM, Y_FLIP_OBS_V4, Y_FLIP_POL_V4
        NEXT_GOAL = INPUT_DIM + POLICY_DIM
        TURNS_TO_GOAL = NEXT_GOAL + 1
        MATCH_OUTCOME_COL = NEXT_GOAL + 2
        RULE_DIST_COL = NEXT_GOAL + 3
        ROW_FLOATS = NEXT_GOAL + 4
    else:
        raise ValueError(f"Unsupported UBNN format {fmt}.")


def _ensure_decompressed(shard_dir: Path, filename: str) -> Path:
    raw_path = shard_dir / filename
    if raw_path.is_file():
        return raw_path
    zst_path = shard_dir / (filename + ".zst")
    if not zst_path.is_file():
        raise FileNotFoundError(f"Missing shard {raw_path} (and {zst_path})")
    try:
        import zstandard as zstd  # type: ignore
        with open(zst_path, "rb") as src, open(raw_path, "wb") as dst:
            zstd.ZstdDecompressor().copy_stream(src, dst)
    except ImportError:
        zstd_bin = shutil.which("zstd")
        if not zstd_bin:
            raise RuntimeError(f"Found compressed {zst_path} but neither `pip install zstandard` nor the `zstd` CLI is installed.")
        subprocess.run([zstd_bin, "-d", "-f", "-q", str(zst_path), "-o", str(raw_path)], check=True)
    return raw_path


def load_shards(shard_dirs: Path | list[Path], fmt_arg: int | None = None):
    """Loads `manifest.json` or `manifest_t*.json` across one or more shard directories; configures the format."""
    raw_dirs = [shard_dirs] if isinstance(shard_dirs, Path) else list(shard_dirs)
    dirs: list[Path] = []
    seen_dirs: set[Path] = set()
    for d in raw_dirs:
        rd = d.resolve()
        if rd not in seen_dirs:
            seen_dirs.add(rd)
            dirs.append(d)

    dir_manifests: list[tuple[Path, Path]] = []
    for sdir in dirs:
        task_manifests = sorted(sdir.glob("manifest_t*.json"))
        single = sdir / "manifest.json"
        mpaths = task_manifests if task_manifests else ([single] if single.is_file() else [])
        if not mpaths:
            raise FileNotFoundError(f"No manifest.json or manifest_t*.json in {sdir}. Generate shards with scripts/nn-generate.cjs.")
        for mp in mpaths:
            dir_manifests.append((sdir, mp))

    first_dir, first_manifest = dir_manifests[0]
    first = json.loads(first_manifest.read_text(encoding="utf-8"))
    fmt = int(first.get("format", 0))
    if fmt_arg is not None and fmt_arg != fmt:
        raise ValueError(f"--format {fmt_arg} does not match the UBNN v{fmt} shards in {first_dir}.")
    configure_format(fmt)
    expected = {"format": NN_FORMAT, "rowFloats": ROW_FLOATS, "inputDim": INPUT_DIM, "policyDim": POLICY_DIM}
    phys_version = first.get("physVersion")
    if type(phys_version) is not int or not 0 < phys_version <= 0xFFFFFFFF:
        raise ValueError(f"Invalid physics version in {first_manifest}.")
    rules_defaults = int(first.get("rulesDefaults", 6 if fmt >= 4 else (3 if fmt == 3 else 1)))
    capabilities = 0
    modes = set()

    entries, arrays, seen = [], [], set()
    for sdir, mpath in dir_manifests:
        meta = json.loads(mpath.read_text(encoding="utf-8"))
        if any(meta.get(key) != value for key, value in expected.items()) or meta.get("physVersion") != phys_version:
            raise ValueError(f"Incompatible UBNN shard manifest {mpath}; every task must share format, shape and physics version.")
        rules_defaults = max(rules_defaults, int(meta.get("rulesDefaults", rules_defaults)))
        capabilities |= int(meta.get("capabilitiesMask", 0))
        modes.add(str(meta.get("mode", "unified-v4" if fmt == 4 else "mixed")))
        task_entries = meta.get("shards")
        if task_entries is None:
            task_entries = [{"file": file.name} for file in sdir.glob("*.bin")]
        for entry in sorted(task_entries, key=lambda e: e["file"]):
            for game in entry.get("games", []):
                if game["seed"] in seen:
                    raise ValueError(f"Duplicate match seed {game['seed']} across manifests ({mpath}); check --seed / -SeedOffset.")
                seen.add(game["seed"])
            fpath = _ensure_decompressed(sdir, entry["file"])
            mm = np.memmap(fpath, dtype="<f4", mode="r")
            if mm.size % ROW_FLOATS != 0:
                raise ValueError(f"Shard {fpath} float count {mm.size} is not divisible by {ROW_FLOATS}.")
            arrays.append(np.array(mm.reshape(-1, ROW_FLOATS), dtype=np.float32, copy=True))
            entries.append(entry)
    if not arrays:
        raise FileNotFoundError(f"No .bin shards listed in {', '.join(str(d) for d in dirs)}. Run scripts/nn-generate.cjs first.")
    mode = modes.pop() if len(modes) == 1 else "mixed"
    meta = {"format": fmt, "rulesDefaults": rules_defaults, "capabilitiesMask": capabilities, "manifests": len(dir_manifests), "dirs": len(dirs)}
    return arrays, phys_version, mode, entries, meta


def split_train_val(shards: list[np.ndarray], val_frac: float = 0.10, entries=None) -> tuple[np.ndarray, np.ndarray]:
    if entries and any("games" in entry for entry in entries):
        groups = {"train": [], "val": []}
        seen = set()
        for shard, entry in zip(shards, entries):
            start = 0
            for game in entry["games"]:
                end = start + game["rows"]
                if game["seed"] in seen or not start < end <= len(shard):
                    raise ValueError("Duplicate match seed or invalid match row count.")
                groups[game["split"]].append(shard[start:end])
                seen.add(game["seed"])
                start = end
            if start != len(shard):
                raise ValueError("Match row counts disagree with the shard size.")
        if groups["train"] and groups["val"]:
            return np.concatenate(groups["train"]), np.concatenate(groups["val"])
        if len(seen) > 1:
            raise ValueError("Generated matches must include both train and validation seeds.")
        print("[train-nn] Single-match smoke dataset: validation cannot measure generalization.")
    if len(shards) >= 4:
        val_shards = max(1, min(len(shards) - 1, int(round(len(shards) * val_frac))))
        train_data = np.concatenate(shards[:-val_shards], axis=0)
        val_data = np.concatenate(shards[-val_shards:], axis=0)
        return train_data, val_data

    data = np.concatenate(shards, axis=0)
    n = (len(data) // 2) * 2
    data = data[:n]
    val_n = max(2, int((n // 2) * val_frac) * 2)
    if n <= 8:
        return data, data.copy()
    train_n = max(2, n - val_n)
    return data[:train_n], data[train_n:]


EXPORT_META = {"rulesDefaults": 6, "capabilitiesMask": 0, "entityHidden": 64, "attnHeads": 4}


def export_ubnn_tensors(tensors_f32: list[np.ndarray], out_path: Path, hidden_dim: int, phys_version: int) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if NN_FORMAT == 4:
        header = struct.pack(
            "<4sHHHHHHBBBBIII",
            NN_MAGIC,
            NN_FORMAT,
            V4_UBU_DIM,
            V4_LIVE_DIM,
            V4_RULES_DIM,
            int(EXPORT_META["entityHidden"]),
            int(hidden_dim),
            int(EXPORT_META["attnHeads"]),
            V4_TRUNK_BLOCKS,
            V4_VALUE_DIM,
            V4_POLICY_PER_UBU,
            int(phys_version),
            int(EXPORT_META["rulesDefaults"]),
            int(EXPORT_META["capabilitiesMask"]),
        )
        assert len(header) == 32
    elif NN_FORMAT == 3:
        header = struct.pack(
            "<4sHHHHIII",
            NN_MAGIC,
            NN_FORMAT,
            hidden_dim,
            INPUT_DIM,
            3,
            phys_version,
            EXPORT_META["rulesDefaults"],
            EXPORT_META["capabilitiesMask"],
        )
        assert len(header) == 24
    else:
        header = struct.pack("<4sHHHHI", NN_MAGIC, NN_FORMAT, hidden_dim, INPUT_DIM, 3, phys_version)
    total_params = 0
    with open(out_path, "wb") as f:
        f.write(header)
        for arr in tensors_f32:
            c_arr = np.ascontiguousarray(arr, dtype=np.float16)
            total_params += c_arr.size
            f.write(c_arr.tobytes())
    return total_params


def build_soft_value_targets(next_goal: np.ndarray, horizon: np.ndarray, gamma: float = 0.96) -> tuple[np.ndarray, np.ndarray]:
    """
    Smooths a signed outcome in [-1, +1] (+/-1 next goal, +/-0.65 clock/turn cap won on score,
    0 formal draw or stalemate) discounted by `horizon` (real physics seconds in v4; turn count
    in v2/v3) into [p_score, p_concede, p_draw], plus a validity mask excluding censored/perturbed
    rows marked with outcome <= -1.5.
    """
    n = len(next_goal)
    targets = np.zeros((n, 3), dtype=np.float32)
    valid = (next_goal > -1.5) & np.isfinite(next_goal)
    max_h = 180.0 if NN_FORMAT == 4 else 240.0
    disc = np.power(gamma, np.clip(horizon, 0.0, max_h)).astype(np.float32)
    s = np.clip(np.where(valid, next_goal, 0.0), -1.0, 1.0)
    edge = np.where(valid, s * (0.5 + 0.5 * disc), 0.0).astype(np.float32)
    targets[:, 0] = np.maximum(0.0, edge)
    targets[:, 1] = np.maximum(0.0, -edge)
    targets[:, 2] = np.where(valid, 1.0 - np.abs(edge), 0.0)
    return targets, valid.astype(np.float32)


def build_match_win_targets(match_outcome: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Maps signed final match outcome in [-1, +1] to win probability in [0, 1] + validity mask."""
    valid = (match_outcome > -1.5) & np.isfinite(match_outcome)
    clipped = np.clip(np.where(valid, match_outcome, 0.0), -1.0, 1.0)
    prob = (0.5 * (1.0 + clipped)).astype(np.float32)
    return prob, valid.astype(np.float32)


def tactical_policy_weights(data: np.ndarray, focus: str = "unified") -> np.ndarray:
    """Upweight high-leverage tactical turns (immediate goals, loose-ball races, defensive Guards, Supers, Pocket/Snap)."""
    if NN_FORMAT == 4:
        skaters = data[:, :V4_LIVE_START].reshape(-1, 16, V4_UBU_DIM)
        own = skaters[:, :8]
        plans = data[:, INPUT_DIM:NEXT_GOAL].reshape(-1, 8, 6)
        live = data[:, V4_LIVE_START:V4_RULES_START]
        rules = data[:, V4_RULES_START:INPUT_DIM]
        timed = (rules[:, 0] > 0.5).astype(np.float32)
        immediate_goal = (np.abs(data[:, NEXT_GOAL]) >= 0.99) & (data[:, TURNS_TO_GOAL] <= 0.05)
        ball_speed = np.hypot(live[:, 2], live[:, 3]) * 1200.0
        own_access = live[:, 50] * 600.0
        opp_access = live[:, 51] * 600.0
        held = (skaters[:, :, 30] > 0.5).any(axis=1)
        race = (~held) & (ball_speed > 55.0) & (np.maximum(own_access, opp_access) < 300.0) & (np.abs(own_access - opp_access) < 120.0)
        can_act = (own[:, :, 0] > 0.5) & (own[:, :, 2] > 0.5)
        guarding = (can_act & (plans[:, :, 5] > 0.5)).any(axis=1)
        defensive_guard = guarding & (live[:, 0] < 0.0) & (opp_access < 190.0)
        charged_super = (can_act & (own[:, :, 35] > 0.5) & (plans[:, :, 4] > 0.5)).any(axis=1)
        dribble_play = (can_act & ((own[:, :, 25] > 0.5) | (own[:, :, 28] > 0.5))).any(axis=1)
        if focus == "immediate":
            added = 0.70 * immediate_goal
        elif focus == "defense":
            added = 0.70 * defensive_guard
        elif focus == "pulse":
            added = timed * (0.75 * immediate_goal + 0.35 * race + 0.35 * (defensive_guard | charged_super))
        else:
            # `unified`: sharpens tactical crises across both settled and timed games, with extra emphasis on timed races.
            added = (
                0.55 * immediate_goal
                + 0.30 * (defensive_guard | charged_super)
                + 0.20 * dribble_play
                + 0.30 * timed * race
            )
        return np.minimum(2.0, 1.0 + added).astype(np.float32)

    if NN_FORMAT != 2:
        raise ValueError("--policy-focus applies to UBNN v2 or UBNN v4 shards only.")
    skaters = data[:, :BALL_START].reshape(-1, 6, SKATER_FLOATS)
    own = skaters[:, :3]
    plans = data[:, INPUT_DIM:NEXT_GOAL].reshape(-1, 3, 6)
    pulse = data[:, MATCH_START + 1] > 0.5
    immediate_goal = (np.abs(data[:, NEXT_GOAL]) == 1) & (data[:, TURNS_TO_GOAL] == 0)
    ball_speed = np.hypot(data[:, BALL_START + 2], data[:, BALL_START + 3]) * 1200
    own_access = data[:, MATCH_START + 12] * 600
    opp_access = data[:, MATCH_START + 13] * 600
    held = (skaters[:, :, 10] > 0.5).any(axis=1)
    race = (~held) & (ball_speed > 55) & (np.maximum(own_access, opp_access) < 300) & (np.abs(own_access - opp_access) < 120)
    guarding = ((own[:, :, 5] > 0.5) & (plans[:, :, 5] > 0.5)).any(axis=1)
    defensive_guard = guarding & (data[:, BALL_START] < 0) & (opp_access < 180)
    charged_super = ((own[:, :, 5] > 0.5) & (own[:, :, 9] >= 0.999) & (plans[:, :, 4] > 0.5)).any(axis=1)
    if focus == "immediate":
        added = 0.75 * immediate_goal
    elif focus == "defense":
        added = 0.75 * defensive_guard
    else:
        added = 0.75 * immediate_goal + 0.35 * race + 0.35 * (defensive_guard | charged_super)
    return np.minimum(2.0, 1.0 + pulse * added).astype(np.float32)


# ---------------------------------------------------------------------------
# Engine 1: Native PyTorch (VRAM-resident CUDA + bf16 Tensor Cores on RTX 4090)
# ---------------------------------------------------------------------------
def train_pytorch(
    train_data: np.ndarray,
    val_data: np.ndarray,
    hidden_dim: int,
    entity_hidden: int,
    attn_heads: int,
    epochs: int,
    batch_size: int,
    lr: float,
    seed: int,
    out_path: Path,
    phys_version: int,
    gamma: float,
    policy_weights: np.ndarray | None = None,
) -> dict:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    torch.manual_seed(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    use_bf16 = device.type == "cuda" and torch.cuda.is_bf16_supported()
    dev_name = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU (PyTorch)"

    class ResBlock(nn.Module):
        def __init__(self, dim: int) -> None:
            super().__init__()
            self.fc = nn.Linear(dim, dim)
            self.ln = nn.LayerNorm(dim, eps=1e-5)
            self.act = nn.SiLU()

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return x + self.act(self.ln(self.fc(x)))

    class UbuballNet(nn.Module):
        def __init__(self, in_dim: int = INPUT_DIM, dim: int = 256) -> None:
            super().__init__()
            self.stem_fc = nn.Linear(in_dim, dim)
            self.stem_ln = nn.LayerNorm(dim, eps=1e-5)
            self.act = nn.SiLU()
            self.b1 = ResBlock(dim)
            self.b2 = ResBlock(dim)
            self.val_head = nn.Linear(dim, VALUE_DIM)
            self.pol_head = nn.Linear(dim, POLICY_DIM)

        def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
            h = self.act(self.stem_ln(self.stem_fc(x)))
            h = self.b2(self.b1(h))
            return self.val_head(h), self.pol_head(h)

    class UbuballEntityNetV4(nn.Module):
        def __init__(self, he: int, ht: int, heads: int) -> None:
            super().__init__()
            assert he % heads == 0
            self.he = he
            self.ht = ht
            self.heads = heads
            self.head_dim = he // heads
            self.act = nn.SiLU()

            self.u1_fc = nn.Linear(V4_UBU_DIM, he)
            self.u1_ln = nn.LayerNorm(he, eps=1e-5)
            self.u2_fc = nn.Linear(he, he)
            self.u2_ln = nn.LayerNorm(he, eps=1e-5)

            self.r_ctx = nn.Linear(V4_RULES_DIM, he, bias=False)
            self.l1_fc = nn.Linear(V4_LIVE_DIM, he)
            self.l1_ln = nn.LayerNorm(he, eps=1e-5)

            self.a_ln = nn.LayerNorm(he, eps=1e-5)
            self.a_qkv = nn.Linear(he, 3 * he)
            self.a_out = nn.Linear(he, he)

            self.r_trk = nn.Linear(V4_RULES_DIM, ht, bias=False)
            self.t0_fc = nn.Linear(5 * he, ht)
            self.t0_ln = nn.LayerNorm(ht, eps=1e-5)
            self.t1 = ResBlock(ht)
            self.t2 = ResBlock(ht)

            self.val_head = nn.Linear(ht, V4_VALUE_DIM)
            self.p1_fc = nn.Linear(he + ht, he)
            self.p1_ln = nn.LayerNorm(he, eps=1e-5)
            self.p2_fc = nn.Linear(he, V4_POLICY_PER_UBU)

        def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
            B = x.shape[0]
            ubu_all = x[:, :V4_LIVE_START].reshape(B, 16, V4_UBU_DIM)
            live = x[:, V4_LIVE_START:V4_RULES_START]
            rules = x[:, V4_RULES_START:V4_INPUT_DIM]

            ubu_mask = ubu_all[:, :, 0] > 0.5  # (B, 16)
            ctx_tok = self.act(self.l1_ln(self.l1_fc(live) + self.r_ctx(rules)))  # (B, He)

            # Encode only occupied skaters so padded slots never touch LayerNorm or biases.
            ubu_toks = torch.zeros((B, 16, self.he), dtype=ctx_tok.dtype, device=x.device)
            if ubu_mask.any():
                u_flat = ubu_all[ubu_mask]
                u_mid = self.act(self.u1_ln(self.u1_fc(u_flat)))
                u_enc = u_mid + self.act(self.u2_ln(self.u2_fc(u_mid)))
                ubu_toks[ubu_mask] = u_enc.to(ubu_toks.dtype)

            tok_pre = torch.cat([ctx_tok.unsqueeze(1), ubu_toks], dim=1)  # (B, 17, He)
            tok_mask = torch.cat([torch.ones((B, 1), dtype=torch.bool, device=x.device), ubu_mask], dim=1)

            tok_norm = torch.zeros_like(tok_pre)
            tok_norm[tok_mask] = self.a_ln(tok_pre[tok_mask]).to(tok_norm.dtype)
            qkv = self.a_qkv(tok_norm)  # (B, 17, 3*He)
            q, k, v = qkv.chunk(3, dim=-1)
            q = q.reshape(B, 17, self.heads, self.head_dim).transpose(1, 2)
            k = k.reshape(B, 17, self.heads, self.head_dim).transpose(1, 2)
            v = v.reshape(B, 17, self.heads, self.head_dim).transpose(1, 2)

            scores = torch.matmul(q, k.transpose(-2, -1)) * (1.0 / math.sqrt(self.head_dim))
            scores = scores.masked_fill(~tok_mask[:, None, None, :], -1e4 if scores.dtype == torch.bfloat16 else -1e9)
            probs = F.softmax(scores.float(), dim=-1).to(v.dtype)
            attn_cat = torch.matmul(probs, v).transpose(1, 2).contiguous().reshape(B, 17, self.he)
            tok_post = tok_pre + self.a_out(attn_cat)

            own_post = tok_post[:, 1:9, :]
            opp_post = tok_post[:, 9:17, :]
            m0 = ubu_mask[:, :8].unsqueeze(-1)
            m1 = ubu_mask[:, 8:].unsqueeze(-1)
            mean_own = (own_post * m0).sum(dim=1) / m0.sum(dim=1).clamp_min(1.0)
            max_own = own_post.masked_fill(~m0, -1e4 if own_post.dtype == torch.bfloat16 else -1e9).max(dim=1).values
            mean_opp = (opp_post * m1).sum(dim=1) / m1.sum(dim=1).clamp_min(1.0)
            max_opp = opp_post.masked_fill(~m1, -1e4 if opp_post.dtype == torch.bfloat16 else -1e9).max(dim=1).values

            pool = torch.cat([tok_post[:, 0, :], mean_own, max_own, mean_opp, max_opp], dim=-1)
            h = self.act(self.t0_ln(self.t0_fc(pool) + self.r_trk(rules)))
            h = self.t2(self.t1(h))
            v_logits = self.val_head(h)

            trunk_exp = h.unsqueeze(1).expand(B, 8, self.ht)
            p_in = torch.cat([own_post, trunk_exp], dim=-1)
            p_hid = self.act(self.p1_ln(self.p1_fc(p_in)))
            p_out = (self.p2_fc(p_hid) * m0).reshape(B, V4_POLICY_DIM)
            return v_logits, p_out

    if NN_FORMAT == 4:
        model: nn.Module = UbuballEntityNetV4(entity_hidden, hidden_dim, attn_heads).to(device)
    else:
        model = UbuballNet(INPUT_DIM, hidden_dim).to(device)

    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(1, epochs), eta_min=lr * 0.05)

    dataset_bytes = train_data.nbytes + val_data.nbytes
    if device.type == "cuda":
        try:
            free_vram, _ = torch.cuda.mem_get_info(device)
            vram_cap = min(16 * (1024 ** 3), int(free_vram * 0.72))
        except Exception:
            vram_cap = 14 * (1024 ** 3)
        vram_resident = dataset_bytes <= vram_cap
    else:
        vram_resident = False
    target_dev = device if vram_resident else torch.device("cpu")

    tr_val_np, tr_vmask_np = build_soft_value_targets(train_data[:, NEXT_GOAL], train_data[:, TURNS_TO_GOAL], gamma)
    va_val_np, va_vmask_np = build_soft_value_targets(val_data[:, NEXT_GOAL], val_data[:, TURNS_TO_GOAL], gamma)

    tr_obs = torch.from_numpy(train_data[:, :INPUT_DIM]).to(target_dev)
    tr_pol = torch.from_numpy(train_data[:, INPUT_DIM:NEXT_GOAL]).to(target_dev)
    tr_val_soft = torch.from_numpy(tr_val_np).to(target_dev)
    tr_val_mask = torch.from_numpy(tr_vmask_np).to(target_dev)
    tr_pol_weights = None if policy_weights is None else torch.from_numpy(policy_weights).to(target_dev)

    va_obs = torch.from_numpy(val_data[:, :INPUT_DIM]).to(target_dev)
    va_pol = torch.from_numpy(val_data[:, INPUT_DIM:NEXT_GOAL]).to(target_dev)
    va_val_soft = torch.from_numpy(va_val_np).to(target_dev)
    va_val_mask = torch.from_numpy(va_vmask_np).to(target_dev)
    va_raw_goal = torch.from_numpy(val_data[:, NEXT_GOAL]).to(target_dev)

    if NN_FORMAT == 4:
        tr_mwin_np, tr_mmask_np = build_match_win_targets(train_data[:, MATCH_OUTCOME_COL])
        va_mwin_np, va_mmask_np = build_match_win_targets(val_data[:, MATCH_OUTCOME_COL])
        tr_mwin = torch.from_numpy(tr_mwin_np).to(target_dev)
        tr_mmask = torch.from_numpy(tr_mmask_np).to(target_dev)
        va_mwin = torch.from_numpy(va_mwin_np).to(target_dev)
        va_mmask = torch.from_numpy(va_mmask_np).to(target_dev)
    else:
        tr_mwin = tr_mmask = va_mwin = va_mmask = None

    obs_flip_idx = torch.tensor(Y_FLIP_OBS, dtype=torch.long, device=device)
    pol_flip_idx = torch.tensor(Y_FLIP_POL, dtype=torch.long, device=device)
    obs_flip_bool = torch.zeros(INPUT_DIM, dtype=torch.bool, device=device)
    obs_flip_bool[obs_flip_idx] = True
    pol_flip_bool = torch.zeros(POLICY_DIM, dtype=torch.bool, device=device)
    pol_flip_bool[pol_flip_idx] = True

    def compute_losses(
        bx_in: torch.Tensor,
        v_logits: torch.Tensor,
        p_out: torch.Tensor,
        y_val: torch.Tensor,
        y_vmask: torch.Tensor,
        y_pol: torch.Tensor,
        y_mwin: torch.Tensor | None = None,
        y_mmask: torch.Tensor | None = None,
        row_weights: torch.Tensor | None = None,
    ):
        v_next = v_logits[:, :3] if NN_FORMAT == 4 else v_logits
        log_probs = F.log_softmax(v_next.float(), dim=-1)
        val_per_row = -(y_val * log_probs).sum(dim=-1)
        val_loss = (val_per_row * y_vmask).sum() / y_vmask.sum().clamp_min(1.0)
        if NN_FORMAT == 4 and y_mwin is not None and y_mmask is not None:
            m_bce = F.binary_cross_entropy_with_logits(v_logits[:, 3].float(), y_mwin, reduction="none")
            val_loss = val_loss + 0.25 * ((m_bce * y_mmask).sum() / y_mmask.sum().clamp_min(1.0))

        p_pred = p_out.float().reshape(-1, SLOTS, 6)
        p_true = y_pol.reshape(-1, SLOTS, 6)
        own_sk = bx_in[:, : SLOTS * SKATER_FLOATS].reshape(-1, SLOTS, SKATER_FLOATS)
        not_guard = p_true[:, :, 5] < 0.5
        if NN_FORMAT == 4:
            active_bool = (own_sk[:, :, 0] > 0.5) & (own_sk[:, :, 2] > 0.5)
            grd_mask = (active_bool & (own_sk[:, :, 24] > 0.5)).float()
            sup_mask = (active_bool & (own_sk[:, :, 35] > 0.5)).float()
        elif NN_FORMAT == 3:
            active_bool = own_sk[:, :, 1] > 0.5
            grd_mask = (own_sk[:, :, 51] > 0.5).float()
            sup_mask = (own_sk[:, :, 12] > 0.5).float()
        else:
            active_bool = own_sk[:, :, 5] > 0.5
            classic_bool = bx_in[:, BALL_START + 17 : BALL_START + 18] > 0.5
            charged_bool = own_sk[:, :, 9] >= 0.999
            grd_mask = active_bool.float()
            sup_mask = (active_bool & (~classic_bool) & charged_bool).float()
        pwr_mask = (active_bool & not_guard).float()
        moving_mask = (active_bool & not_guard & (p_true[:, :, 2] > 0.02)).float()

        if row_weights is not None:
            weight = row_weights[:, None]
            grd_mask = grd_mask * weight
            pwr_mask = pwr_mask * weight
            sup_mask = sup_mask * weight
            moving_mask = moving_mask * weight

        active_denom = moving_mask.sum().clamp_min(1.0)
        grd_denom = grd_mask.sum().clamp_min(1.0)
        pwr_denom = pwr_mask.sum().clamp_min(1.0)
        sup_denom = sup_mask.sum().clamp_min(1.0)

        raw_dir = p_pred[:, :, 0:2]
        dir_norm = raw_dir.norm(dim=-1, keepdim=True).clamp_min(1e-6)
        unit_dir = raw_dir / dir_norm
        dir_l = (F.smooth_l1_loss(unit_dir, p_true[:, :, 0:2], reduction="none").sum(dim=-1) * moving_mask).sum() / active_denom
        norm_pen = (((dir_norm.squeeze(-1) - 1.0) ** 2) * moving_mask).sum() / active_denom
        dir_loss = dir_l + 0.05 * norm_pen

        pwr_loss = (F.binary_cross_entropy_with_logits(p_pred[:, :, 2], p_true[:, :, 2], reduction="none") * pwr_mask).sum() / pwr_denom
        spin_loss = (F.smooth_l1_loss(torch.tanh(p_pred[:, :, 3]), p_true[:, :, 3], reduction="none") * moving_mask).sum() / active_denom
        sup_loss = (F.binary_cross_entropy_with_logits(p_pred[:, :, 4], p_true[:, :, 4], reduction="none") * sup_mask).sum() / sup_denom
        grd_loss = (F.binary_cross_entropy_with_logits(p_pred[:, :, 5], p_true[:, :, 5], reduction="none") * grd_mask).sum() / grd_denom

        pol_loss = dir_loss + 0.6 * pwr_loss + 0.5 * spin_loss + 0.4 * sup_loss + 0.6 * grd_loss
        return val_loss + 0.85 * pol_loss, val_loss, pol_loss

    n_train = tr_obs.shape[0]
    n_val = va_obs.shape[0]
    eff_bs = min(batch_size, n_train)
    val_bs = min(max(batch_size, 4096), n_val)
    t0 = time.perf_counter()
    history = []
    best_val_total = float("inf")
    best_epoch = 1
    best_state = None

    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(n_train, device=target_dev)
        ep_val_loss = 0.0
        ep_pol_loss = 0.0
        steps = 0

        for start in range(0, n_train, eff_bs):
            idx = perm[start : start + eff_bs]
            bx = tr_obs[idx].to(device, non_blocking=True).clone()
            bp = tr_pol[idx].to(device, non_blocking=True).clone()
            bv = tr_val_soft[idx].to(device, non_blocking=True)
            bm = tr_val_mask[idx].to(device, non_blocking=True)
            bmw = None if tr_mwin is None else tr_mwin[idx].to(device, non_blocking=True)
            bmm = None if tr_mmask is None else tr_mmask[idx].to(device, non_blocking=True)
            pw = None if tr_pol_weights is None else tr_pol_weights[idx].to(device, non_blocking=True)

            flip_mask = torch.rand(bx.shape[0], device=device) < 0.5
            if flip_mask.any():
                bx[flip_mask.unsqueeze(1) & obs_flip_bool] *= -1.0
                bp[flip_mask.unsqueeze(1) & pol_flip_bool] *= -1.0

            opt.zero_grad(set_to_none=True)
            if use_bf16:
                with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                    vl, po = model(bx)
                loss, v_l, p_l = compute_losses(bx, vl.float(), po.float(), bv, bm, bp, bmw, bmm, pw)
            else:
                vl, po = model(bx)
                loss, v_l, p_l = compute_losses(bx, vl, po, bv, bm, bp, bmw, bmm, pw)

            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()
            ep_val_loss += float(v_l.detach())
            ep_pol_loss += float(p_l.detach())
            steps += 1

        sched.step()
        model.eval()
        va_vl_sum = 0.0
        va_pl_sum = 0.0
        va_rows_seen = 0
        dec_correct = 0.0
        dec_total = 0.0
        cos_sum = 0.0
        cos_total = 0.0
        with torch.no_grad():
            for v_start in range(0, n_val, val_bs):
                v_end = min(n_val, v_start + val_bs)
                vbx = va_obs[v_start:v_end].to(device, non_blocking=True)
                vbp = va_pol[v_start:v_end].to(device, non_blocking=True)
                vbv = va_val_soft[v_start:v_end].to(device, non_blocking=True)
                vbm = va_val_mask[v_start:v_end].to(device, non_blocking=True)
                vmw = None if va_mwin is None else va_mwin[v_start:v_end].to(device, non_blocking=True)
                vmm = None if va_mmask is None else va_mmask[v_start:v_end].to(device, non_blocking=True)
                vrg = va_raw_goal[v_start:v_end].to(device, non_blocking=True)

                if use_bf16:
                    with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                        v_va, p_va = model(vbx)
                    _, b_vl, b_pl = compute_losses(vbx, v_va.float(), p_va.float(), vbv, vbm, vbp, vmw, vmm)
                else:
                    v_va, p_va = model(vbx)
                    _, b_vl, b_pl = compute_losses(vbx, v_va, p_va, vbv, vbm, vbp, vmw, vmm)

                bn = vbx.shape[0]
                va_vl_sum += float(b_vl) * bn
                va_pl_sum += float(b_pl) * bn
                va_rows_seen += bn

                probs = F.softmax(v_va[:, :3].float(), dim=-1)
                pred_edge = probs[:, 0] - probs[:, 1]
                decided_mask = (vrg.abs() > 0.5) & (vrg > -1.5)
                if decided_mask.any():
                    dec_correct += float(((pred_edge[decided_mask] * vrg[decided_mask]) > 0).float().sum())
                    dec_total += float(decided_mask.sum())

                p_va_3 = p_va.float().reshape(-1, SLOTS, 6)
                p_true_3 = vbp.reshape(-1, SLOTS, 6)
                mv_m = (p_true_3[:, :, 5] < 0.5) & (p_true_3[:, :, 2] > 0.05)
                if NN_FORMAT == 4:
                    own_occ = vbx[:, : SLOTS * SKATER_FLOATS].reshape(-1, SLOTS, SKATER_FLOATS)[:, :, 0] > 0.5
                    mv_m = mv_m & own_occ
                if mv_m.any():
                    p_norm = F.normalize(p_va_3[:, :, 0:2], dim=-1)
                    t_norm = F.normalize(p_true_3[:, :, 0:2], dim=-1)
                    cos_sum += float((p_norm * t_norm).sum(dim=-1)[mv_m].sum())
                    cos_total += float(mv_m.sum())

        va_vl = va_vl_sum / max(1, va_rows_seen)
        va_pl = va_pl_sum / max(1, va_rows_seen)
        va_total = va_vl + 0.85 * va_pl
        if va_total < best_val_total:
            best_val_total = va_total
            best_epoch = ep
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

        val_sign_acc = dec_correct / dec_total if dec_total > 0 else 0.0
        cos_sim = cos_sum / cos_total if cos_total > 0 else 0.0

        history.append({
            "epoch": ep,
            "trainValLoss": round(ep_val_loss / max(1, steps), 4),
            "trainPolLoss": round(ep_pol_loss / max(1, steps), 4),
            "valValLoss": round(va_vl, 4),
            "valPolLoss": round(va_pl, 4),
            "valGoalSignAcc": round(val_sign_acc, 4),
            "valAngleCos": round(cos_sim, 4),
        })
        if ep == 1 or ep % max(1, epochs // 5) == 0 or ep == epochs:
            print(
                f"  [Epoch {ep:02d}/{epochs:02d}] val_loss={va_vl:.4f} pol_loss={va_pl:.4f} "
                f"goal_acc={val_sign_acc*100:.1f}% angle_cos={cos_sim:.3f}"
            )

    if best_state is not None:
        model.load_state_dict(best_state)
    elapsed = time.perf_counter() - t0

    if NN_FORMAT == 4:
        assert isinstance(model, UbuballEntityNetV4)
        tensors = [
            model.u1_fc.weight.detach().cpu().numpy().T,
            model.u1_fc.bias.detach().cpu().numpy(),
            model.u1_ln.weight.detach().cpu().numpy(),
            model.u1_ln.bias.detach().cpu().numpy(),
            model.u2_fc.weight.detach().cpu().numpy().T,
            model.u2_fc.bias.detach().cpu().numpy(),
            model.u2_ln.weight.detach().cpu().numpy(),
            model.u2_ln.bias.detach().cpu().numpy(),
            model.r_ctx.weight.detach().cpu().numpy().T,
            model.l1_fc.weight.detach().cpu().numpy().T,
            model.l1_fc.bias.detach().cpu().numpy(),
            model.l1_ln.weight.detach().cpu().numpy(),
            model.l1_ln.bias.detach().cpu().numpy(),
            model.a_ln.weight.detach().cpu().numpy(),
            model.a_ln.bias.detach().cpu().numpy(),
            model.a_qkv.weight.detach().cpu().numpy().T,
            model.a_qkv.bias.detach().cpu().numpy(),
            model.a_out.weight.detach().cpu().numpy().T,
            model.a_out.bias.detach().cpu().numpy(),
            model.r_trk.weight.detach().cpu().numpy().T,
            model.t0_fc.weight.detach().cpu().numpy().T,
            model.t0_fc.bias.detach().cpu().numpy(),
            model.t0_ln.weight.detach().cpu().numpy(),
            model.t0_ln.bias.detach().cpu().numpy(),
            model.t1.fc.weight.detach().cpu().numpy().T,
            model.t1.fc.bias.detach().cpu().numpy(),
            model.t1.ln.weight.detach().cpu().numpy(),
            model.t1.ln.bias.detach().cpu().numpy(),
            model.t2.fc.weight.detach().cpu().numpy().T,
            model.t2.fc.bias.detach().cpu().numpy(),
            model.t2.ln.weight.detach().cpu().numpy(),
            model.t2.ln.bias.detach().cpu().numpy(),
            model.val_head.weight.detach().cpu().numpy().T,
            model.val_head.bias.detach().cpu().numpy(),
            model.p1_fc.weight.detach().cpu().numpy().T,
            model.p1_fc.bias.detach().cpu().numpy(),
            model.p1_ln.weight.detach().cpu().numpy(),
            model.p1_ln.bias.detach().cpu().numpy(),
            model.p2_fc.weight.detach().cpu().numpy().T,
            model.p2_fc.bias.detach().cpu().numpy(),
        ]
    else:
        assert isinstance(model, UbuballNet)
        tensors = [
            model.stem_fc.weight.detach().cpu().numpy().T,
            model.stem_fc.bias.detach().cpu().numpy(),
            model.stem_ln.weight.detach().cpu().numpy(),
            model.stem_ln.bias.detach().cpu().numpy(),
            model.b1.fc.weight.detach().cpu().numpy().T,
            model.b1.fc.bias.detach().cpu().numpy(),
            model.b1.ln.weight.detach().cpu().numpy(),
            model.b1.ln.bias.detach().cpu().numpy(),
            model.b2.fc.weight.detach().cpu().numpy().T,
            model.b2.fc.bias.detach().cpu().numpy(),
            model.b2.ln.weight.detach().cpu().numpy(),
            model.b2.ln.bias.detach().cpu().numpy(),
            model.val_head.weight.detach().cpu().numpy().T,
            model.val_head.bias.detach().cpu().numpy(),
            model.pol_head.weight.detach().cpu().numpy().T,
            model.pol_head.bias.detach().cpu().numpy(),
        ]
    total_params = export_ubnn_tensors(tensors, out_path, hidden_dim, phys_version)
    return {
        "backend": "pytorch",
        "device": dev_name,
        "bf16": use_bf16,
        "vramResident": vram_resident,
        "gamma": gamma,
        "bestEpoch": best_epoch,
        "parameters": total_params,
        "bytes": out_path.stat().st_size,
        "elapsedSeconds": round(elapsed, 2),
        "finalMetrics": history[best_epoch - 1],
        "history": history,
    }


# ---------------------------------------------------------------------------
# Engine 2: Portable Vectorized NumPy AdamW Fallback (CI & CPU-only systems)
# ---------------------------------------------------------------------------
def _silu_fwd(z: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    sig = 1.0 / (1.0 + np.exp(-np.clip(z, -40.0, 40.0)))
    return z * sig, sig


def _silu_bwd(dout: np.ndarray, z: np.ndarray, sig: np.ndarray) -> np.ndarray:
    return dout * sig * (1.0 + z * (1.0 - sig))


def _ln_fwd(x: np.ndarray, g: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, tuple]:
    mean = x.mean(axis=-1, keepdims=True)
    xc = x - mean
    var = (xc * xc).mean(axis=-1, keepdims=True)
    inv_std = 1.0 / np.sqrt(var + 1e-5)
    xhat = xc * inv_std
    return xhat * g + b, (xhat, inv_std, g)


def _ln_bwd(dout: np.ndarray, cache: tuple) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    xhat, inv_std, g = cache
    reduce_axes = tuple(range(dout.ndim - 1))
    dg = (dout * xhat).sum(axis=reduce_axes)
    db = dout.sum(axis=reduce_axes)
    dxhat = dout * g
    d = xhat.shape[-1]
    dx = (inv_std / d) * (d * dxhat - dxhat.sum(axis=-1, keepdims=True) - xhat * (dxhat * xhat).sum(axis=-1, keepdims=True))
    return dx, dg, db


def _v4_numpy_fwd_bwd(
    params: dict[str, np.ndarray],
    bx: np.ndarray,
    bv: np.ndarray,
    bm: np.ndarray,
    bp: np.ndarray,
    bmw: np.ndarray,
    bmm: np.ndarray,
    he: int,
    ht: int,
    heads: int,
    need_grad: bool = True,
    row_weights: np.ndarray | None = None,
):
    N = bx.shape[0]
    dh = he // heads
    scale = 1.0 / math.sqrt(dh)

    ubu_all = bx[:, :V4_LIVE_START].reshape(N, 16, V4_UBU_DIM)
    live = bx[:, V4_LIVE_START:V4_RULES_START]
    rules = bx[:, V4_RULES_START:V4_INPUT_DIM]
    ubu_mask = ubu_all[:, :, 0] > 0.5  # (N, 16)
    tok_mask = np.concatenate([np.ones((N, 1), dtype=bool), ubu_mask], axis=1)  # (N, 17)

    # Token 0: context
    z_ctx = live @ params["l1W"] + params["l1b"] + rules @ params["rCtxW"]
    ln_ctx, c_l1 = _ln_fwd(z_ctx, params["l1g"], params["l1be"])
    ctx_tok, sig_l1 = _silu_fwd(ln_ctx)

    # Tokens 1..16: occupied skaters only
    u_flat = ubu_all[ubu_mask]
    zu1 = u_flat @ params["u1W"] + params["u1b"]
    ln_u1, c_u1 = _ln_fwd(zu1, params["u1g"], params["u1be"])
    u_mid, sig_u1 = _silu_fwd(ln_u1)

    zu2 = u_mid @ params["u2W"] + params["u2b"]
    ln_u2, c_u2 = _ln_fwd(zu2, params["u2g"], params["u2be"])
    u_a2, sig_u2 = _silu_fwd(ln_u2)
    u_enc = u_mid + u_a2

    ubu_toks = np.zeros((N, 16, he), dtype=bx.dtype)
    ubu_toks[ubu_mask] = u_enc
    tok_pre = np.concatenate([ctx_tok[:, None, :], ubu_toks], axis=1)  # (N, 17, He)

    # Pre-LN + QKV on active tokens only
    tok_active = tok_pre[tok_mask]
    ln_a_act, c_aln = _ln_fwd(tok_active, params["aLnG"], params["aLnBe"])
    qkv_act = ln_a_act @ params["aQkvW"] + params["aQkvB"]
    qkv = np.zeros((N, 17, 3 * he), dtype=bx.dtype)
    qkv[tok_mask] = qkv_act

    q = qkv[:, :, :he].reshape(N, 17, heads, dh).transpose(0, 2, 1, 3)
    k = qkv[:, :, he : 2 * he].reshape(N, 17, heads, dh).transpose(0, 2, 1, 3)
    v = qkv[:, :, 2 * he :].reshape(N, 17, heads, dh).transpose(0, 2, 1, 3)

    scores = np.matmul(q, k.transpose(0, 1, 3, 2)) * scale
    scores = np.where(tok_mask[:, None, None, :], scores, -1e9)
    sm_max = scores.max(axis=-1, keepdims=True)
    sm_exp = np.where(tok_mask[:, None, None, :], np.exp(scores - sm_max), 0.0)
    probs = sm_exp / np.maximum(1e-12, sm_exp.sum(axis=-1, keepdims=True))
    attn_out = np.matmul(probs, v)  # (N, A, 17, Dh)
    attn_cat = attn_out.transpose(0, 2, 1, 3).reshape(N, 17, he)

    tok_post = np.zeros_like(tok_pre)
    tok_post[tok_mask] = tok_pre[tok_mask] + (attn_cat[tok_mask] @ params["aOutW"] + params["aOutB"])

    # Symmetric team pooling: [ctx, mean_own, max_own, mean_opp, max_opp]
    own_post = tok_post[:, 1:9, :]
    opp_post = tok_post[:, 9:17, :]
    m0 = ubu_mask[:, :8]
    m1 = ubu_mask[:, 8:]
    cnt0 = np.maximum(1.0, m0.sum(axis=1, keepdims=True).astype(bx.dtype))
    cnt1 = np.maximum(1.0, m1.sum(axis=1, keepdims=True).astype(bx.dtype))
    mean_own = (own_post * m0[:, :, None]).sum(axis=1) / cnt0
    mean_opp = (opp_post * m1[:, :, None]).sum(axis=1) / cnt1

    own_masked = np.where(m0[:, :, None], own_post, -1e30)
    opp_masked = np.where(m1[:, :, None], opp_post, -1e30)
    idx_max0 = own_masked.argmax(axis=1)  # (N, He)
    idx_max1 = opp_masked.argmax(axis=1)  # (N, He)
    max_own = np.take_along_axis(own_masked, idx_max0[:, None, :], axis=1)[:, 0, :]
    max_opp = np.take_along_axis(opp_masked, idx_max1[:, None, :], axis=1)[:, 0, :]

    pool = np.concatenate([tok_post[:, 0, :], mean_own, max_own, mean_opp, max_opp], axis=-1)

    zt0 = pool @ params["t0W"] + params["t0b"] + rules @ params["rTrkW"]
    ln_t0, c_t0 = _ln_fwd(zt0, params["t0g"], params["t0be"])
    h0, sig_t0 = _silu_fwd(ln_t0)

    zt1 = h0 @ params["t1W"] + params["t1b"]
    ln_t1, c_t1 = _ln_fwd(zt1, params["t1g"], params["t1be"])
    a1, sig_t1 = _silu_fwd(ln_t1)
    h1 = h0 + a1

    zt2 = h1 @ params["t2W"] + params["t2b"]
    ln_t2, c_t2 = _ln_fwd(zt2, params["t2g"], params["t2be"])
    a2, sig_t2 = _silu_fwd(ln_t2)
    h2 = h1 + a2

    v_logits = h2 @ params["vW"] + params["vb"]  # (N, 4)

    # Per-ubu policy head on occupied own slots
    trunk_rep = np.broadcast_to(h2[:, None, :], (N, 8, ht))
    p_cat_all = np.concatenate([own_post, trunk_rep], axis=-1)  # (N, 8, He+Ht)
    p_cat_occ = p_cat_all[m0]
    zp1 = p_cat_occ @ params["p1W"] + params["p1b"]
    ln_p1, c_p1 = _ln_fwd(zp1, params["p1g"], params["p1be"])
    phid_occ, sig_p1 = _silu_fwd(ln_p1)
    p3_occ = phid_occ @ params["p2W"] + params["p2b"]
    p3 = np.zeros((N, 8, 6), dtype=bx.dtype)
    p3[m0] = p3_occ
    p_out = p3.reshape(N, V4_POLICY_DIM)

    # Losses
    v_next = v_logits[:, :3]
    vm = v_next.max(axis=-1, keepdims=True)
    ve = np.exp(v_next - vm)
    v_probs = ve / ve.sum(axis=-1, keepdims=True)
    vm_sum = max(1.0, float(bm.sum()))
    val_per_row = -np.sum(bv * np.log(np.clip(v_probs, 1e-7, 1.0)), axis=-1)
    val_next_loss = float((val_per_row * bm).sum() / vm_sum)

    win_prob = 1.0 / (1.0 + np.exp(-np.clip(v_logits[:, 3], -30.0, 30.0)))
    mm_sum = max(1.0, float(bmm.sum()))
    m_bce = -(bmw * np.log(np.clip(win_prob, 1e-7, 1.0)) + (1.0 - bmw) * np.log(np.clip(1.0 - win_prob, 1e-7, 1.0)))
    val_match_loss = float((m_bce * bmm).sum() / mm_sum)
    val_loss = val_next_loss + 0.25 * val_match_loss

    t3 = bp.reshape(N, 8, 6)
    own_sk = ubu_all[:, :8, :]
    active = m0 & (own_sk[:, :, 2] > 0.5)
    not_grd = t3[:, :, 5] < 0.5
    grd_m = (active & (own_sk[:, :, 24] > 0.5)).astype(np.float32)
    sup_m = (active & (own_sk[:, :, 35] > 0.5)).astype(np.float32)
    pwr_m = (active & not_grd).astype(np.float32)
    mv = (active & not_grd & (t3[:, :, 2] > 0.02)).astype(np.float32)

    if row_weights is not None:
        w_col = row_weights[:, None]
        grd_m *= w_col
        pwr_m *= w_col
        sup_m *= w_col
        mv *= w_col

    mv_sum = max(1.0, float(mv.sum()))
    grd_sum = max(1.0, float(grd_m.sum()))
    pwr_sum = max(1.0, float(pwr_m.sum()))
    sup_sum = max(1.0, float(sup_m.sum()))

    raw_dir = p3[:, :, 0:2]
    dir_norm = np.maximum(1e-6, np.linalg.norm(raw_dir, axis=-1, keepdims=True))
    unit_dir = raw_dir / dir_norm
    diff_dir = unit_dir - t3[:, :, 0:2]
    norm_err = dir_norm.squeeze(-1) - 1.0
    dir_loss = float((((0.5 * (diff_dir * diff_dir).sum(axis=-1) + 0.05 * (norm_err * norm_err)) * mv).sum()) / mv_sum)

    sig_pwr = 1.0 / (1.0 + np.exp(-np.clip(p3[:, :, 2], -30.0, 30.0)))
    sig_sup = 1.0 / (1.0 + np.exp(-np.clip(p3[:, :, 4], -30.0, 30.0)))
    sig_grd = 1.0 / (1.0 + np.exp(-np.clip(p3[:, :, 5], -30.0, 30.0)))
    th_spin = np.tanh(np.clip(p3[:, :, 3], -15.0, 15.0))
    diff_spin = th_spin - t3[:, :, 3]
    spin_loss = float(0.5 * ((diff_spin * diff_spin) * mv).sum() / mv_sum)

    bce_masked = lambda p, y, m, denom: float((-(y * np.log(np.clip(p, 1e-7, 1.0)) + (1.0 - y) * np.log(np.clip(1.0 - p, 1e-7, 1.0))) * m).sum() / denom)
    pol_loss = (
        dir_loss
        + 0.6 * bce_masked(sig_pwr, t3[:, :, 2], pwr_m, pwr_sum)
        + 0.5 * spin_loss
        + 0.4 * bce_masked(sig_sup, t3[:, :, 4], sup_m, sup_sum)
        + 0.6 * bce_masked(sig_grd, t3[:, :, 5], grd_m, grd_sum)
    )

    if not need_grad:
        return val_loss, pol_loss, v_probs, p_out, v_logits

    # Backward pass
    dv_next = ((v_probs - bv) * bm[:, None]) / vm_sum
    dv_win = (0.25 * (win_prob - bmw) * bmm) / mm_sum
    dv = np.concatenate([dv_next, dv_win[:, None]], axis=-1)

    dp3 = np.zeros_like(p3)
    proj = (diff_dir * unit_dir).sum(axis=-1, keepdims=True)
    d_raw_dir = (diff_dir - proj * unit_dir) / dir_norm + 0.10 * norm_err[:, :, None] * unit_dir
    dp3[:, :, 0:2] = (d_raw_dir * mv[:, :, None]) / mv_sum
    dp3[:, :, 2] = 0.6 * ((sig_pwr - t3[:, :, 2]) * pwr_m) / pwr_sum
    dp3[:, :, 3] = 0.5 * (diff_spin * (1.0 - th_spin * th_spin) * mv) / mv_sum
    dp3[:, :, 4] = 0.4 * ((sig_sup - t3[:, :, 4]) * sup_m) / sup_sum
    dp3[:, :, 5] = 0.6 * ((sig_grd - t3[:, :, 5]) * grd_m) / grd_sum
    dp3 *= 0.85

    grads: dict[str, np.ndarray] = {}
    dp_occ = dp3[m0]
    grads["p2W"] = phid_occ.T @ dp_occ
    grads["p2b"] = dp_occ.sum(axis=0)
    dphid_occ = dp_occ @ params["p2W"].T
    dln_p1 = _silu_bwd(dphid_occ, ln_p1, sig_p1)
    dzp1, grads["p1g"], grads["p1be"] = _ln_bwd(dln_p1, c_p1)
    grads["p1W"] = p_cat_occ.T @ dzp1
    grads["p1b"] = dzp1.sum(axis=0)

    dp_cat_occ = dzp1 @ params["p1W"].T
    dp_cat_all = np.zeros_like(p_cat_all)
    dp_cat_all[m0] = dp_cat_occ
    down_post_pol = dp_cat_all[:, :, :he]
    dh2_pol = dp_cat_all[:, :, he:].sum(axis=1)

    grads["vW"] = h2.T @ dv
    grads["vb"] = dv.sum(axis=0)
    dh2 = dv @ params["vW"].T + dh2_pol

    dln_t2 = _silu_bwd(dh2, ln_t2, sig_t2)
    dzt2, grads["t2g"], grads["t2be"] = _ln_bwd(dln_t2, c_t2)
    grads["t2W"] = h1.T @ dzt2
    grads["t2b"] = dzt2.sum(axis=0)

    dh1 = dh2 + dzt2 @ params["t2W"].T
    dln_t1 = _silu_bwd(dh1, ln_t1, sig_t1)
    dzt1, grads["t1g"], grads["t1be"] = _ln_bwd(dln_t1, c_t1)
    grads["t1W"] = h0.T @ dzt1
    grads["t1b"] = dzt1.sum(axis=0)

    dh0 = dh1 + dzt1 @ params["t1W"].T
    dln_t0 = _silu_bwd(dh0, ln_t0, sig_t0)
    dzt0, grads["t0g"], grads["t0be"] = _ln_bwd(dln_t0, c_t0)
    grads["t0W"] = pool.T @ dzt0
    grads["t0b"] = dzt0.sum(axis=0)
    grads["rTrkW"] = rules.T @ dzt0

    dpool = dzt0 @ params["t0W"].T
    dtok_post = np.zeros_like(tok_post)
    dtok_post[:, 0, :] = dpool[:, :he]

    dmean0 = (dpool[:, he : 2 * he][:, None, :] / cnt0[:, :, None]) * m0[:, :, None]
    dmax0 = np.zeros_like(own_post)
    np.put_along_axis(dmax0, idx_max0[:, None, :], dpool[:, 2 * he : 3 * he][:, None, :], axis=1)
    dtok_post[:, 1:9, :] = dmean0 + dmax0 * m0[:, :, None] + down_post_pol

    dmean1 = (dpool[:, 3 * he : 4 * he][:, None, :] / cnt1[:, :, None]) * m1[:, :, None]
    dmax1 = np.zeros_like(opp_post)
    np.put_along_axis(dmax1, idx_max1[:, None, :], dpool[:, 4 * he : 5 * he][:, None, :], axis=1)
    dtok_post[:, 9:17, :] = dmean1 + dmax1 * m1[:, :, None]

    dtok_post_act = dtok_post[tok_mask]
    attn_cat_act = attn_cat[tok_mask]
    grads["aOutW"] = attn_cat_act.T @ dtok_post_act
    grads["aOutB"] = dtok_post_act.sum(axis=0)

    dattn_cat = np.zeros_like(attn_cat)
    dattn_cat[tok_mask] = dtok_post_act @ params["aOutW"].T
    dO = dattn_cat.reshape(N, 17, heads, dh).transpose(0, 2, 1, 3)

    dprobs = np.matmul(dO, v.transpose(0, 1, 3, 2))
    dV = np.matmul(probs.transpose(0, 1, 3, 2), dO)
    dscores = probs * (dprobs - (probs * dprobs).sum(axis=-1, keepdims=True))
    dscores = np.where(tok_mask[:, None, :, None] & tok_mask[:, None, None, :], dscores, 0.0)
    dscaled = dscores * scale
    dQ = np.matmul(dscaled, k)
    dK = np.matmul(dscaled.transpose(0, 1, 3, 2), q)

    dq_flat = dQ.transpose(0, 2, 1, 3).reshape(N, 17, he)
    dk_flat = dK.transpose(0, 2, 1, 3).reshape(N, 17, he)
    dv_flat = dV.transpose(0, 2, 1, 3).reshape(N, 17, he)
    dqkv = np.concatenate([dq_flat, dk_flat, dv_flat], axis=-1)
    dqkv_act = dqkv[tok_mask]

    grads["aQkvW"] = ln_a_act.T @ dqkv_act
    grads["aQkvB"] = dqkv_act.sum(axis=0)
    dln_a_act = dqkv_act @ params["aQkvW"].T
    dtok_pre_attn_act, grads["aLnG"], grads["aLnBe"] = _ln_bwd(dln_a_act, c_aln)

    dtok_pre = np.zeros_like(tok_pre)
    dtok_pre[tok_mask] = dtok_post_act + dtok_pre_attn_act

    # Context token 0 backward
    dctx = dtok_pre[:, 0, :]
    dln_ctx = _silu_bwd(dctx, ln_ctx, sig_l1)
    dz_ctx, grads["l1g"], grads["l1be"] = _ln_bwd(dln_ctx, c_l1)
    grads["l1W"] = live.T @ dz_ctx
    grads["l1b"] = dz_ctx.sum(axis=0)
    grads["rCtxW"] = rules.T @ dz_ctx

    # Ubu tokens 1..16 backward (occupied skaters only)
    du_enc = dtok_pre[:, 1:, :][ubu_mask]
    dln_u2 = _silu_bwd(du_enc, ln_u2, sig_u2)
    dzu2, grads["u2g"], grads["u2be"] = _ln_bwd(dln_u2, c_u2)
    grads["u2W"] = u_mid.T @ dzu2
    grads["u2b"] = dzu2.sum(axis=0)

    du_mid = du_enc + dzu2 @ params["u2W"].T
    dln_u1 = _silu_bwd(du_mid, ln_u1, sig_u1)
    dzu1, grads["u1g"], grads["u1be"] = _ln_bwd(dln_u1, c_u1)
    grads["u1W"] = u_flat.T @ dzu1
    grads["u1b"] = dzu1.sum(axis=0)
    return val_loss, pol_loss, grads


def train_numpy_fallback(
    train_data: np.ndarray,
    val_data: np.ndarray,
    hidden_dim: int,
    entity_hidden: int,
    attn_heads: int,
    epochs: int,
    batch_size: int,
    lr: float,
    seed: int,
    out_path: Path,
    phys_version: int,
    gamma: float,
    policy_weights: np.ndarray | None = None,
) -> dict:
    rng = np.random.default_rng(seed)
    H = hidden_dim

    def kaiming(in_d: int, out_d: int) -> np.ndarray:
        return (rng.standard_normal((in_d, out_d)) * math.sqrt(2.0 / in_d)).astype(np.float32)

    if NN_FORMAT == 4:
        He = entity_hidden
        params = {
            "u1W": kaiming(V4_UBU_DIM, He), "u1b": np.zeros(He, dtype=np.float32),
            "u1g": np.ones(He, dtype=np.float32), "u1be": np.zeros(He, dtype=np.float32),
            "u2W": kaiming(He, He) * 0.5, "u2b": np.zeros(He, dtype=np.float32),
            "u2g": np.ones(He, dtype=np.float32), "u2be": np.zeros(He, dtype=np.float32),
            "rCtxW": kaiming(V4_RULES_DIM, He) * 0.5,
            "l1W": kaiming(V4_LIVE_DIM, He), "l1b": np.zeros(He, dtype=np.float32),
            "l1g": np.ones(He, dtype=np.float32), "l1be": np.zeros(He, dtype=np.float32),
            "aLnG": np.ones(He, dtype=np.float32), "aLnBe": np.zeros(He, dtype=np.float32),
            "aQkvW": kaiming(He, 3 * He) * 0.5, "aQkvB": np.zeros(3 * He, dtype=np.float32),
            "aOutW": kaiming(He, He) * 0.5, "aOutB": np.zeros(He, dtype=np.float32),
            "rTrkW": kaiming(V4_RULES_DIM, H) * 0.5,
            "t0W": kaiming(5 * He, H), "t0b": np.zeros(H, dtype=np.float32),
            "t0g": np.ones(H, dtype=np.float32), "t0be": np.zeros(H, dtype=np.float32),
            "t1W": kaiming(H, H) * 0.5, "t1b": np.zeros(H, dtype=np.float32),
            "t1g": np.ones(H, dtype=np.float32), "t1be": np.zeros(H, dtype=np.float32),
            "t2W": kaiming(H, H) * 0.5, "t2b": np.zeros(H, dtype=np.float32),
            "t2g": np.ones(H, dtype=np.float32), "t2be": np.zeros(H, dtype=np.float32),
            "vW": kaiming(H, V4_VALUE_DIM) * 0.2, "vb": np.zeros(V4_VALUE_DIM, dtype=np.float32),
            "p1W": kaiming(He + H, He) * 0.5, "p1b": np.zeros(He, dtype=np.float32),
            "p1g": np.ones(He, dtype=np.float32), "p1be": np.zeros(He, dtype=np.float32),
            "p2W": kaiming(He, V4_POLICY_PER_UBU) * 0.2, "p2b": np.zeros(V4_POLICY_PER_UBU, dtype=np.float32),
        }
    else:
        params = {
            "sW": kaiming(INPUT_DIM, H), "sb": np.zeros(H, dtype=np.float32),
            "sg": np.ones(H, dtype=np.float32), "sbe": np.zeros(H, dtype=np.float32),
            "b1W": kaiming(H, H) * 0.5, "b1b": np.zeros(H, dtype=np.float32),
            "b1g": np.ones(H, dtype=np.float32), "b1be": np.zeros(H, dtype=np.float32),
            "b2W": kaiming(H, H) * 0.5, "b2b": np.zeros(H, dtype=np.float32),
            "b2g": np.ones(H, dtype=np.float32), "b2be": np.zeros(H, dtype=np.float32),
            "vW": kaiming(H, VALUE_DIM) * 0.2, "vb": np.zeros(VALUE_DIM, dtype=np.float32),
            "pW": kaiming(H, POLICY_DIM) * 0.2, "pb": np.zeros(POLICY_DIM, dtype=np.float32),
        }
    m_state = {k: np.zeros_like(v) for k, v in params.items()}
    v_state = {k: np.zeros_like(v) for k, v in params.items()}
    step_num = 0

    tr_obs = train_data[:, :INPUT_DIM]
    tr_pol = train_data[:, INPUT_DIM:NEXT_GOAL]
    tr_val, tr_vmask = build_soft_value_targets(train_data[:, NEXT_GOAL], train_data[:, TURNS_TO_GOAL], gamma)
    va_obs = val_data[:, :INPUT_DIM]
    va_pol = val_data[:, INPUT_DIM:NEXT_GOAL]
    va_val, va_vmask = build_soft_value_targets(val_data[:, NEXT_GOAL], val_data[:, TURNS_TO_GOAL], gamma)
    va_goal = val_data[:, NEXT_GOAL]

    if NN_FORMAT == 4:
        tr_mwin, tr_mmask = build_match_win_targets(train_data[:, MATCH_OUTCOME_COL])
        va_mwin, va_mmask = build_match_win_targets(val_data[:, MATCH_OUTCOME_COL])
    else:
        tr_mwin = tr_mmask = va_mwin = va_mmask = np.zeros(1, dtype=np.float32)

    def fwd_bwd_mlp(bx: np.ndarray, bv: np.ndarray, bm: np.ndarray, bp: np.ndarray, need_grad: bool = True, row_weights: np.ndarray | None = None):
        N = bx.shape[0]
        z0 = bx @ params["sW"] + params["sb"]
        ln0, c_ln0 = _ln_fwd(z0, params["sg"], params["sbe"])
        h0, sig0 = _silu_fwd(ln0)

        z1 = h0 @ params["b1W"] + params["b1b"]
        ln1, c_ln1 = _ln_fwd(z1, params["b1g"], params["b1be"])
        a1, sig1 = _silu_fwd(ln1)
        h1 = h0 + a1

        z2 = h1 @ params["b2W"] + params["b2b"]
        ln2, c_ln2 = _ln_fwd(z2, params["b2g"], params["b2be"])
        a2, sig2 = _silu_fwd(ln2)
        h2 = h1 + a2

        v_logits = h2 @ params["vW"] + params["vb"]
        p_out = h2 @ params["pW"] + params["pb"]

        vm = v_logits.max(axis=-1, keepdims=True)
        ve = np.exp(v_logits - vm)
        v_probs = ve / ve.sum(axis=-1, keepdims=True)
        vm_sum = max(1.0, float(bm.sum()))
        val_per_row = -np.sum(bv * np.log(np.clip(v_probs, 1e-7, 1.0)), axis=-1)
        val_loss = float((val_per_row * bm).sum() / vm_sum)

        p3 = p_out.reshape(N, SLOTS, 6)
        t3 = bp.reshape(N, SLOTS, 6)
        own_sk = bx[:, : SLOTS * SKATER_FLOATS].reshape(N, SLOTS, SKATER_FLOATS)
        not_grd = t3[:, :, 5] < 0.5
        if NN_FORMAT == 3:
            active = own_sk[:, :, 1] > 0.5
            grd_m = (own_sk[:, :, 51] > 0.5).astype(np.float32)
            sup_m = (own_sk[:, :, 12] > 0.5).astype(np.float32)
        else:
            active = own_sk[:, :, 5] > 0.5
            classic_m = bx[:, BALL_START + 17 : BALL_START + 18] > 0.5
            charged = own_sk[:, :, 9] >= 0.999
            grd_m = active.astype(np.float32)
            sup_m = (active & (~classic_m) & charged).astype(np.float32)
        pwr_m = (active & not_grd).astype(np.float32)
        mv = (active & not_grd & (t3[:, :, 2] > 0.02)).astype(np.float32)

        if row_weights is not None:
            weight = row_weights[:, None]
            grd_m *= weight
            pwr_m *= weight
            sup_m *= weight
            mv *= weight

        mv_sum = max(1.0, float(mv.sum()))
        grd_sum = max(1.0, float(grd_m.sum()))
        pwr_sum = max(1.0, float(pwr_m.sum()))
        sup_sum = max(1.0, float(sup_m.sum()))

        raw_dir = p3[:, :, 0:2]
        dir_norm = np.maximum(1e-6, np.linalg.norm(raw_dir, axis=-1, keepdims=True))
        unit_dir = raw_dir / dir_norm
        diff_dir = unit_dir - t3[:, :, 0:2]
        norm_err = dir_norm.squeeze(-1) - 1.0
        dir_loss = float((((0.5 * (diff_dir * diff_dir).sum(axis=-1) + 0.05 * (norm_err * norm_err)) * mv).sum()) / mv_sum)

        sig_pwr = 1.0 / (1.0 + np.exp(-np.clip(p3[:, :, 2], -30, 30)))
        sig_sup = 1.0 / (1.0 + np.exp(-np.clip(p3[:, :, 4], -30, 30)))
        sig_grd = 1.0 / (1.0 + np.exp(-np.clip(p3[:, :, 5], -30, 30)))
        th_spin = np.tanh(np.clip(p3[:, :, 3], -15, 15))
        diff_spin = th_spin - t3[:, :, 3]
        spin_loss = float(0.5 * ((diff_spin * diff_spin) * mv).sum() / mv_sum)

        bce_masked = lambda p, y, m, denom: float((-(y * np.log(np.clip(p, 1e-7, 1.0)) + (1 - y) * np.log(np.clip(1 - p, 1e-7, 1.0))) * m).sum() / denom)
        pol_loss = (
            dir_loss
            + 0.6 * bce_masked(sig_pwr, t3[:, :, 2], pwr_m, pwr_sum)
            + 0.5 * spin_loss
            + 0.4 * bce_masked(sig_sup, t3[:, :, 4], sup_m, sup_sum)
            + 0.6 * bce_masked(sig_grd, t3[:, :, 5], grd_m, grd_sum)
        )

        if not need_grad:
            return val_loss, pol_loss, v_probs, p_out

        dv = ((v_probs - bv) * bm[:, None]) / vm_sum
        dp3 = np.zeros_like(p3)
        proj = (diff_dir * unit_dir).sum(axis=-1, keepdims=True)
        d_raw_dir = (diff_dir - proj * unit_dir) / dir_norm + 0.10 * norm_err[:, :, None] * unit_dir
        dp3[:, :, 0:2] = (d_raw_dir * mv[:, :, None]) / mv_sum
        dp3[:, :, 2] = 0.6 * ((sig_pwr - t3[:, :, 2]) * pwr_m) / pwr_sum
        dp3[:, :, 3] = 0.5 * (diff_spin * (1.0 - th_spin * th_spin) * mv) / mv_sum
        dp3[:, :, 4] = 0.4 * ((sig_sup - t3[:, :, 4]) * sup_m) / sup_sum
        dp3[:, :, 5] = 0.6 * ((sig_grd - t3[:, :, 5]) * grd_m) / grd_sum
        dp = (0.85 * dp3).reshape(N, POLICY_DIM)

        grads = {}
        grads["vW"] = h2.T @ dv
        grads["vb"] = dv.sum(axis=0)
        grads["pW"] = h2.T @ dp
        grads["pb"] = dp.sum(axis=0)

        dh2 = dv @ params["vW"].T + dp @ params["pW"].T
        dln2 = _silu_bwd(dh2, ln2, sig2)
        dz2, grads["b2g"], grads["b2be"] = _ln_bwd(dln2, c_ln2)
        grads["b2W"] = h1.T @ dz2
        grads["b2b"] = dz2.sum(axis=0)

        dh1 = dh2 + dz2 @ params["b2W"].T
        dln1 = _silu_bwd(dh1, ln1, sig1)
        dz1, grads["b1g"], grads["b1be"] = _ln_bwd(dln1, c_ln1)
        grads["b1W"] = h0.T @ dz1
        grads["b1b"] = dz1.sum(axis=0)

        dh0 = dh1 + dz1 @ params["b1W"].T
        dln0 = _silu_bwd(dh0, ln0, sig0)
        dz0, grads["sg"], grads["sbe"] = _ln_bwd(dln0, c_ln0)
        grads["sW"] = bx.T @ dz0
        grads["sb"] = dz0.sum(axis=0)
        return val_loss, pol_loss, grads

    n_train = len(tr_obs)
    eff_bs = min(batch_size, n_train)
    t0 = time.perf_counter()
    history = []
    best_val_total = float("inf")
    best_epoch = 1
    best_params = None

    for ep in range(1, epochs + 1):
        perm = rng.permutation(n_train)
        ep_vl, ep_pl, steps = 0.0, 0.0, 0
        cur_lr = lr * (0.5 * (1.0 + math.cos(math.pi * (ep - 1) / max(1, epochs))) * 0.95 + 0.05)

        for start in range(0, n_train, eff_bs):
            idx = perm[start : start + eff_bs]
            bx = tr_obs[idx].copy()
            bp = tr_pol[idx].copy()
            bv = tr_val[idx]
            bm = tr_vmask[idx]

            flip = rng.random(len(idx)) < 0.5
            if flip.any():
                bx[np.ix_(flip, Y_FLIP_OBS)] *= -1.0
                bp[np.ix_(flip, Y_FLIP_POL)] *= -1.0

            pw = None if policy_weights is None else policy_weights[idx]
            if NN_FORMAT == 4:
                vl, pl, grads = _v4_numpy_fwd_bwd(
                    params, bx, bv, bm, bp, tr_mwin[idx], tr_mmask[idx],
                    entity_hidden, H, attn_heads, need_grad=True, row_weights=pw,
                )
            else:
                vl, pl, grads = fwd_bwd_mlp(bx, bv, bm, bp, row_weights=pw)

            step_num += 1
            bc1 = 1.0 - 0.9 ** step_num
            bc2 = 1.0 - 0.999 ** step_num
            for k, p in params.items():
                g = np.clip(grads[k], -2.0, 2.0)
                if k.endswith("W"):
                    p *= (1.0 - cur_lr * 1e-4)
                m_state[k] = 0.9 * m_state[k] + 0.1 * g
                v_state[k] = 0.999 * v_state[k] + 0.001 * (g * g)
                p -= cur_lr * (m_state[k] / bc1) / (np.sqrt(v_state[k] / bc2) + 1e-8)

            ep_vl += vl
            ep_pl += pl
            steps += 1

        if NN_FORMAT == 4:
            va_vl, va_pl, va_probs, va_pout, _ = _v4_numpy_fwd_bwd(
                params, va_obs, va_val, va_vmask, va_pol, va_mwin, va_mmask,
                entity_hidden, H, attn_heads, need_grad=False,
            )
        else:
            va_vl, va_pl, va_probs, va_pout = fwd_bwd_mlp(va_obs, va_val, va_vmask, va_pol, need_grad=False)

        va_total = va_vl + 0.85 * va_pl
        if va_total < best_val_total:
            best_val_total = va_total
            best_epoch = ep
            best_params = {k: v.copy() for k, v in params.items()}

        pred_edge = va_probs[:, 0] - va_probs[:, 1]
        dec_m = (np.abs(va_goal) > 0.5) & (va_goal > -1.5)
        sign_acc = float(np.mean((pred_edge[dec_m] * va_goal[dec_m]) > 0)) if dec_m.any() else 0.0

        p3 = va_pout.reshape(-1, SLOTS, 6)
        t3 = va_pol.reshape(-1, SLOTS, 6)
        mv_m = (t3[:, :, 5] < 0.5) & (t3[:, :, 2] > 0.05)
        if NN_FORMAT == 4:
            own_occ = va_obs[:, : SLOTS * SKATER_FLOATS].reshape(-1, SLOTS, SKATER_FLOATS)[:, :, 0] > 0.5
            mv_m = mv_m & own_occ
        if mv_m.any():
            pn = p3[:, :, 0:2] / np.maximum(1e-6, np.linalg.norm(p3[:, :, 0:2], axis=-1, keepdims=True))
            tn = t3[:, :, 0:2] / np.maximum(1e-6, np.linalg.norm(t3[:, :, 0:2], axis=-1, keepdims=True))
            cos_sim = float(((pn * tn).sum(axis=-1))[mv_m].mean())
        else:
            cos_sim = 0.0

        history.append({
            "epoch": ep,
            "trainValLoss": round(ep_vl / max(1, steps), 4),
            "trainPolLoss": round(ep_pl / max(1, steps), 4),
            "valValLoss": round(va_vl, 4),
            "valPolLoss": round(va_pl, 4),
            "valGoalSignAcc": round(sign_acc, 4),
            "valAngleCos": round(cos_sim, 4),
        })
        if ep == 1 or ep % max(1, epochs // 5) == 0 or ep == epochs:
            print(
                f"  [Epoch {ep:02d}/{epochs:02d}] val_loss={va_vl:.4f} pol_loss={va_pl:.4f} "
                f"goal_acc={sign_acc*100:.1f}% angle_cos={cos_sim:.3f}"
            )

    if best_params is not None:
        params = best_params
    elapsed = time.perf_counter() - t0
    if NN_FORMAT == 4:
        tensors = [
            params["u1W"], params["u1b"], params["u1g"], params["u1be"],
            params["u2W"], params["u2b"], params["u2g"], params["u2be"],
            params["rCtxW"],
            params["l1W"], params["l1b"], params["l1g"], params["l1be"],
            params["aLnG"], params["aLnBe"],
            params["aQkvW"], params["aQkvB"],
            params["aOutW"], params["aOutB"],
            params["rTrkW"],
            params["t0W"], params["t0b"], params["t0g"], params["t0be"],
            params["t1W"], params["t1b"], params["t1g"], params["t1be"],
            params["t2W"], params["t2b"], params["t2g"], params["t2be"],
            params["vW"], params["vb"],
            params["p1W"], params["p1b"], params["p1g"], params["p1be"],
            params["p2W"], params["p2b"],
        ]
    else:
        tensors = [
            params["sW"], params["sb"], params["sg"], params["sbe"],
            params["b1W"], params["b1b"], params["b1g"], params["b1be"],
            params["b2W"], params["b2b"], params["b2g"], params["b2be"],
            params["vW"], params["vb"],
            params["pW"], params["pb"],
        ]
    total_params = export_ubnn_tensors(tensors, out_path, hidden_dim, phys_version)
    return {
        "backend": "numpy-fallback",
        "device": "CPU (NumPy)",
        "bf16": False,
        "vramResident": False,
        "gamma": gamma,
        "bestEpoch": best_epoch,
        "parameters": total_params,
        "bytes": out_path.stat().st_size,
        "elapsedSeconds": round(elapsed, 2),
        "finalMetrics": history[best_epoch - 1],
        "history": history,
    }


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Train Ububall Neural CPU model and export UBNN fp16 weights.")
    parser.add_argument("--shards", type=Path, nargs="+", default=[root / "personal" / "nn-shards"], help="One or more directories containing .bin shards")
    parser.add_argument("--out", type=Path, default=None, help="Output .bin weight path (default: web/assets/ububall-net.bin for v4/v2, ububall-net-custom.bin for v3)")
    parser.add_argument("--format", type=int, choices=[2, 3, 4], default=None, help="Expected UBNN format (default: the shard manifest's)")
    parser.add_argument("--report", type=Path, default=root / "personal" / "nn-train-report.json", help="Training metrics JSON output")
    parser.add_argument("--hidden", type=int, default=None, help="Hidden trunk dimension (default: 192 for v4, 384 for v3, 256 for v2)")
    parser.add_argument("--entity-hidden", type=int, default=64, help="Per-ubu & attention token width for UBNN v4 (default: 64)")
    parser.add_argument("--heads", type=int, default=4, help="Attention head count for UBNN v4 (default: 4)")
    parser.add_argument("--epochs", type=int, default=25, help="Training epochs (default: 25)")
    parser.add_argument("--batch-size", type=int, default=4096, help="Mini-batch size (default: 4096 for RTX 4090)")
    parser.add_argument("--lr", type=float, default=3e-4, help="Peak AdamW learning rate")
    parser.add_argument("--gamma", type=float, default=None, help="Discount factor (default: 0.96/sec for v4, 0.993/turn Pulse v2, 0.985/turn otherwise)")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    parser.add_argument("--policy-focus", choices=["uniform", "unified", "pulse", "immediate", "defense"], default=None, help="Upweight tactical positions in the training policy loss")
    parser.add_argument("--backend", choices=["auto", "torch", "numpy"], default="auto", help="Training backend")
    args = parser.parse_args()

    shards, phys_version, shard_mode, entries, shard_meta = load_shards(args.shards, args.format)
    if args.hidden is None:
        args.hidden = 192 if NN_FORMAT == 4 else (384 if NN_FORMAT == 3 else 256)
    if args.policy_focus is None:
        args.policy_focus = "unified" if NN_FORMAT == 4 else "uniform"
    if args.out is None:
        args.out = root / "web" / "assets" / ("ububall-net-custom.bin" if NN_FORMAT == 3 else "ububall-net.bin")
    if NN_FORMAT == 4 and (args.entity_hidden < 16 or args.entity_hidden % args.heads != 0):
        raise ValueError(f"--entity-hidden ({args.entity_hidden}) must be >= 16 and divisible by --heads ({args.heads}).")

    EXPORT_META["rulesDefaults"] = shard_meta["rulesDefaults"]
    EXPORT_META["capabilitiesMask"] = shard_meta["capabilitiesMask"]
    EXPORT_META["entityHidden"] = args.entity_hidden
    EXPORT_META["attnHeads"] = args.heads

    if args.gamma is not None:
        gamma = args.gamma
    elif NN_FORMAT == 4:
        gamma = 0.96
    else:
        gamma = 0.993 if "pulse" in shard_mode.lower() else 0.985

    shard_count = len(shards)
    train_data, val_data = split_train_val(shards, val_frac=0.10, entries=entries)
    del shards, entries
    policy_weights = None if args.policy_focus == "uniform" else tactical_policy_weights(train_data, args.policy_focus)
    total_rows = len(train_data) + len(val_data)
    dir_note = f" across {shard_meta['dirs']} dirs" if shard_meta.get("dirs", 1) > 1 else ""
    extra_meta = (
        f", He={args.entity_hidden}, Ht={args.hidden}, heads={args.heads}, rulesDefaults={EXPORT_META['rulesDefaults']}, capabilities=0x{EXPORT_META['capabilitiesMask']:02x}"
        if NN_FORMAT == 4
        else (f", rulesDefaults={EXPORT_META['rulesDefaults']}, capabilities=0x{EXPORT_META['capabilitiesMask']:02x}" if NN_FORMAT == 3 else "")
    )
    print(
        f"[train-nn] Loaded UBNN v{NN_FORMAT}: {total_rows:,} rows across {shard_count} shards from {shard_meta['manifests']} manifest(s){dir_note} "
        f"({len(train_data):,} train, {len(val_data):,} val), mode={shard_mode}, gamma={gamma}, focus={args.policy_focus}, physVersion={phys_version}{extra_meta}"
    )

    use_torch = False
    if args.backend in ("auto", "torch"):
        try:
            import torch  # noqa: F401
            use_torch = True
        except ImportError:
            if args.backend == "torch":
                raise
            print("[train-nn] PyTorch not installed in current Python; using vectorized NumPy AdamW fallback.")

    if use_torch:
        res = train_pytorch(
            train_data, val_data, args.hidden, args.entity_hidden, args.heads,
            args.epochs, args.batch_size, args.lr, args.seed, args.out, phys_version, gamma, policy_weights,
        )
    else:
        eff_bs = min(args.batch_size, 256 if NN_FORMAT == 4 else 512)
        res = train_numpy_fallback(
            train_data, val_data, args.hidden, args.entity_hidden, args.heads,
            args.epochs, eff_bs, args.lr * 3.0, args.seed, args.out, phys_version, gamma, policy_weights,
        )

    res["trainRows"] = int(len(train_data))
    res["valRows"] = int(len(val_data))
    res["physVersion"] = phys_version
    res["format"] = NN_FORMAT
    if NN_FORMAT >= 3:
        res["rulesDefaults"] = EXPORT_META["rulesDefaults"]
        res["capabilitiesMask"] = EXPORT_META["capabilitiesMask"]
    if NN_FORMAT == 4:
        res["entityHidden"] = args.entity_hidden
        res["trunkHidden"] = args.hidden
        res["attnHeads"] = args.heads
    res["policyFocus"] = args.policy_focus
    if policy_weights is not None:
        res["policyWeights"] = {"upweightedRows": int((policy_weights > 1).sum()), "mean": float(policy_weights.mean())}
    res["outPath"] = str(args.out)

    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
    print(f"[train-nn] Exported {res['parameters']:,} params ({res['bytes'] / 1024:.2f} KiB) -> {args.out}")


if __name__ == "__main__":
    main()