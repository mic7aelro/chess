"""Fine-tune Maia-2 on one player's games, then score it against plain Maia-2 on their newest games.

    python finetune.py mic7aelro                      # "you" vectors only (minutes)
    python finetune.py mic7aelro --mode top           # also the transformer and heads (needs more games)
    python finetune.py mic7aelro --base rapid         # start from Maia-2's rapid weights instead of blitz

Reads data/<user>/dataset.jsonl (build_dataset.py). Training stops when the validation games stop
improving and keeps the best epoch. The test games are touched once, at the end.
Saves data/<user>/personal-<mode>-<base>.pt.
"""
from __future__ import annotations

import argparse
import json
import math
import time

import torch
import torch.nn.functional as F

from games import DATA
from personal import CLASSES, PersonalMaia, device_auto, encode_rows, load_base, masked_log_probs

DEFAULTS = {"vector": {"lr": 1e-2, "epochs": 40, "patience": 5, "wd": 0.0},
            "top": {"lr": 2e-5, "epochs": 12, "patience": 2, "wd": 1e-4}}


def batches(n: int, size: int, shuffle: bool, gen: torch.Generator | None = None):
    order = torch.randperm(n, generator=gen) if shuffle else torch.arange(n)
    for i in range(0, n, size):
        yield order[i:i + size]


def run(model, data, idx, device):
    b = {k: v[idx].to(device) for k, v in data.items()}
    policy, value = model(b["boards"], b["elo_self"], b["elo_oppo"], b["tc"])
    return masked_log_probs(policy, b["legal"]), value, b


@torch.no_grad()
def evaluate(model, data, device, batch=512) -> dict[str, dict[str, float]]:
    """Per time class: how often the top guess is the move played, top-3, and average log loss."""
    model.eval()
    stats = {c: {"n": 0, "top1": 0, "top3": 0, "nll": 0.0} for c in CLASSES + ["all"]}
    for idx in batches(len(data["label"]), batch, shuffle=False):
        logp, _, b = run(model, data, idx, device)
        top3 = logp.topk(3, dim=-1).indices
        hit1 = top3[:, 0] == b["label"]
        hit3 = (top3 == b["label"][:, None]).any(dim=-1)
        nll = -logp.gather(1, b["label"][:, None]).squeeze(1)
        for c, name in enumerate(CLASSES):
            m = b["tc"] == c
            for key in (name, "all"):
                s = stats[key]
                s["n"] += int(m.sum())
                s["top1"] += int(hit1[m].sum())
                s["top3"] += int(hit3[m].sum())
                s["nll"] += float(nll[m].sum())
    return {k: {"n": s["n"], "top1": s["top1"] / s["n"], "top3": s["top3"] / s["n"], "nll": s["nll"] / s["n"]}
            for k, s in stats.items() if s["n"]}


def zeroed(model):
    """Context: the "you" vectors at zero, i.e. plain Maia-2 (exact in vector mode)."""
    class _Z:
        def __enter__(self):
            self.saved = model.you.weight.data.clone()
            model.you.weight.data.zero_()
        def __exit__(self, *_):
            model.you.weight.data.copy_(self.saved)
    return _Z()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("user")
    ap.add_argument("--base", choices=["blitz", "rapid"], default="blitz")
    ap.add_argument("--mode", choices=["vector", "top"], default="vector")
    ap.add_argument("--lr", type=float)
    ap.add_argument("--epochs", type=int)
    ap.add_argument("--patience", type=int)
    ap.add_argument("--batch", type=int, default=256)
    ap.add_argument("--value-weight", type=float, default=0.0, help="also learn your win chances (0 = moves only)")
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    cfg = {**DEFAULTS[a.mode], **{k: v for k, v in vars(a).items() if k in ("lr", "epochs", "patience") and v is not None}}
    torch.manual_seed(a.seed)
    gen = torch.Generator().manual_seed(a.seed)

    path = DATA / a.user.lower() / "dataset.jsonl"
    rows = [json.loads(l) for l in path.open()] if path.exists() else []
    rows = [r for r in rows if r["time_class"] in CLASSES]
    if not rows:
        raise SystemExit(f"No dataset at {path}. Run: python build_dataset.py {a.user}")
    data = {s: encode_rows([r for r in rows if r["split"] == s]) for s in ("train", "val", "test")}
    print(f"positions: train {len(data['train']['label'])}, val {len(data['val']['label'])}, test {len(data['test']['label'])}")

    device = device_auto()
    model = PersonalMaia(load_base(a.base, device)).to(device)
    params = model.set_mode(a.mode)
    print(f"device {device}; training {sum(p.numel() for p in params):,} of {sum(p.numel() for p in model.parameters()):,} parameters ({a.mode})")

    # Sanity check: with the vectors at zero this is exactly Maia-2.
    model.eval()
    with torch.no_grad():
        idx = torch.arange(min(8, len(data["val"]["label"])))
        b = {k: v[idx].to(device) for k, v in data["val"].items()}
        ours, _ = model(b["boards"], b["elo_self"], b["elo_oppo"], b["tc"])
        theirs, _, _ = model.base(b["boards"], b["elo_self"], b["elo_oppo"])
        assert torch.allclose(ours, theirs, atol=1e-4), "personal forward pass differs from Maia-2's"

    with zeroed(model):
        base_val = evaluate(model, data["val"], device)
        base_test = evaluate(model, data["test"], device)
    print(f"Maia-2 ({a.base}) on your validation games: top-1 {base_val['all']['top1']:.1%}, log loss {base_val['all']['nll']:.3f}")

    opt = torch.optim.AdamW(params, lr=cfg["lr"], weight_decay=cfg["wd"])
    best, best_state, bad = math.inf, None, 0
    for epoch in range(1, cfg["epochs"] + 1):
        t0 = time.time()
        if a.mode == "top":
            model.train()
            model.base.chess_cnn.eval()       # frozen trunk: keep its BatchNorm statistics as released
        else:
            model.eval()                      # frozen network: no dropout noise while the vectors learn
        total = 0.0
        for idx in batches(len(data["train"]["label"]), a.batch, shuffle=True, gen=gen):
            logp, value, b = run(model, data["train"], idx, device)
            loss = F.nll_loss(logp, b["label"])
            if a.value_weight:
                loss = loss + a.value_weight * F.mse_loss(value, b["value"])
            opt.zero_grad()
            loss.backward()
            opt.step()
            total += loss.item() * len(idx)
        val = evaluate(model, data["val"], device)
        mark = ""
        if val["all"]["nll"] < best - 1e-4:
            best, bad, mark = val["all"]["nll"], 0, " *"
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
        else:
            bad += 1
        print(f"epoch {epoch:>2}  train loss {total / len(data['train']['label']):.3f}  "
              f"val top-1 {val['all']['top1']:.1%}  val loss {val['all']['nll']:.3f}  {time.time() - t0:.0f}s{mark}")
        if bad >= cfg["patience"]:
            break

    model.load_state_dict(best_state)
    test = evaluate(model, data["test"], device)
    print(f"\nYour newest games (test), Maia-2 {a.base} vs. the model of you:")
    print(f"  {'':<6} {'positions':>9}  {'top-1':>15}  {'top-3':>15}  {'log loss':>13}")
    for k in [c for c in CLASSES if c in test] + ["all"]:
        b0, t = base_test[k], test[k]
        print(f"  {k:<6} {t['n']:>9}  {b0['top1']:>6.1%} -> {t['top1']:>6.1%}  {b0['top3']:>6.1%} -> {t['top3']:>6.1%}"
              f"  {b0['nll']:.3f} -> {t['nll']:.3f}")
    norms = model.you.weight.norm(dim=1).tolist()
    print("  'you' vector size: " + ", ".join(f"{c} {n:.2f}" for c, n in zip(CLASSES, norms)))

    out = DATA / a.user.lower() / f"personal-{a.mode}-{a.base}.pt"
    saved = {"you": model.you.weight.detach().cpu()} if a.mode == "vector" else \
        {k: v.cpu() for k, v in model.state_dict().items()}
    torch.save({"mode": a.mode, "base": a.base, "classes": CLASSES, "state": saved,
                "test": test, "baseline_test": base_test}, out)
    print(f"saved {out.relative_to(DATA.parent)}")


if __name__ == "__main__":
    main()
