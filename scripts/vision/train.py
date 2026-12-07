"""Train the square classifier and export folded int8 weights.

Usage: train.py OUT_PREFIX TRAIN.npz [TRAIN2.npz ...] --val=a.npz,b.npz [--epochs=N] [--width=16]
Writes OUT_PREFIX.pt and OUT_PREFIX.json ({classes, layers:[{type, shape, scale[], q(base64 int8), bias[]}]}).
"""
import sys, json, base64, time
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F

CLASSES = ['.', 'P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k']


class Net(nn.Module):
    def __init__(self, w=16):
        super().__init__()
        self.c1 = nn.Conv2d(3, w, 3, padding=1, bias=False); self.b1 = nn.BatchNorm2d(w)
        self.c2 = nn.Conv2d(w, 2 * w, 3, padding=1, bias=False); self.b2 = nn.BatchNorm2d(2 * w)
        self.c3 = nn.Conv2d(2 * w, 4 * w, 3, padding=1, bias=False); self.b3 = nn.BatchNorm2d(4 * w)
        self.drop = nn.Dropout(0.2)
        self.fc = nn.Linear(4 * w * 16, 13)

    def forward(self, x):
        x = F.max_pool2d(F.relu(self.b1(self.c1(x))), 2)
        x = F.max_pool2d(F.relu(self.b2(self.c2(x))), 2)
        x = F.max_pool2d(F.relu(self.b3(self.c3(x))), 2)
        return self.fc(self.drop(x.flatten(1)))


def to_tensor(x):
    return torch.from_numpy(x).permute(0, 3, 1, 2).float().div_(255.0)


def evaluate(model, X, Y, dev):
    model.eval(); correct = 0; conf = np.zeros((13, 13), int)
    with torch.no_grad():
        for i in range(0, len(X), 4096):
            p = model(to_tensor(X[i:i + 4096]).to(dev)).argmax(1).cpu().numpy()
            np.add.at(conf, (Y[i:i + 4096], p), 1)
    return np.trace(conf) / conf.sum(), conf


def fold(conv, bn):
    w = conv.weight.detach().cpu().numpy()
    g = (bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach().cpu().numpy()
    b = (bn.bias - bn.running_mean * bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach().cpu().numpy()
    return w * g[:, None, None, None], b


def quant(w):
    """Per-output-channel symmetric int8."""
    flat = w.reshape(w.shape[0], -1)
    scale = np.abs(flat).max(1) / 127.0 + 1e-12
    q = np.clip(np.round(flat / scale[:, None]), -127, 127).astype(np.int8)
    return q, scale


def export(model, path):
    layers = []
    for conv, bn in [(model.c1, model.b1), (model.c2, model.b2), (model.c3, model.b3)]:
        w, b = fold(conv, bn); q, s = quant(w)
        layers.append({'type': 'conv', 'shape': list(w.shape), 'scale': s.tolist(), 'bias': b.tolist(), 'q': base64.b64encode(q.tobytes()).decode()})
    w = model.fc.weight.detach().cpu().numpy(); b = model.fc.bias.detach().cpu().numpy(); q, s = quant(w)
    layers.append({'type': 'dense', 'shape': list(w.shape), 'scale': s.tolist(), 'bias': b.tolist(), 'q': base64.b64encode(q.tobytes()).decode()})
    json.dump({'classes': CLASSES, 'input': 32, 'layers': layers}, open(path, 'w'), separators=(',', ':'))


def main():
    out = sys.argv[1]
    trains = [a for a in sys.argv[2:] if not a.startswith('--')]
    opts = dict(a[2:].split('=') for a in sys.argv[2:] if a.startswith('--'))
    vals = opts.get('val', '').split(',') if opts.get('val') else []
    epochs = int(opts.get('epochs', 12)); width = int(opts.get('width', 16))
    X = np.concatenate([np.load(t)['x'] for t in trains]); Y = np.concatenate([np.load(t)['y'] for t in trains]).astype(np.int64)
    V = [(v, np.load(v)['x'], np.load(v)['y'].astype(np.int64)) for v in vals]
    dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
    model = Net(width).to(dev)
    print('params', sum(p.numel() for p in model.parameters()), 'train', X.shape)
    opt = torch.optim.AdamW(model.parameters(), 3e-3, weight_decay=1e-4)
    steps = epochs * (len(X) // 256)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 3e-3, total_steps=steps)
    Xt = torch.from_numpy(X); Yt = torch.from_numpy(Y)
    for ep in range(epochs):
        model.train(); perm = torch.randperm(len(X)); t0 = time.time(); tot = 0
        for i in range(0, len(X) - 255, 256):
            idx = perm[i:i + 256]
            xb = Xt[idx].permute(0, 3, 1, 2).float().div_(255.0).to(dev)
            # colour jitter: random per-sample channel gain/offset and occasional greyscale
            g = 1 + (torch.rand(len(idx), 3, 1, 1, device=dev) - 0.5) * 0.2
            o = (torch.rand(len(idx), 1, 1, 1, device=dev) - 0.5) * 0.15
            xb = (xb * g + o).clamp(0, 1)
            grey = torch.rand(len(idx), device=dev) < 0.1
            xb[grey] = xb[grey].mean(1, keepdim=True).expand(-1, 3, -1, -1)
            loss = F.cross_entropy(model(xb), Yt[idx].to(dev), label_smoothing=0.05)
            opt.zero_grad(); loss.backward(); opt.step(); sched.step(); tot += loss.item()
        msg = f'ep {ep} loss {tot / (len(X) // 256):.4f} {time.time() - t0:.0f}s'
        for name, vx, vy in V:
            acc, _ = evaluate(model, vx, vy, dev); msg += f' | {name} {acc:.4f}'
        print(msg, flush=True)
    for name, vx, vy in V:
        acc, conf = evaluate(model, vx, vy, dev)
        print(name, acc); print('confusions (true->pred, count):', [(CLASSES[i], CLASSES[j], int(conf[i, j])) for i in range(13) for j in range(13) if i != j and conf[i, j] > 10])
    model.cpu(); torch.save(model.state_dict(), out + '.pt'); export(model, out + '.json')


if __name__ == '__main__':
    main()
