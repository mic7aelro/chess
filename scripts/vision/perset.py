"""Per-piece-set accuracy of a trained model on fresh synthetic boards (to measure unseen sets).

Usage: perset.py MODEL.pt WIDTH PIECES_PNG_DIR set1,set2,...
"""
import os, sys
import numpy as np, torch
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen, train  # noqa: E402

if __name__ == '__main__':
    model_path, width, root, sets = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4].split(',')
    m = train.Net(width); m.load_state_dict(torch.load(model_path)); m.eval()
    for s in sets:
        with Pool(max(1, (os.cpu_count() or 4) - 2)) as p:
            res = p.map(gen.render, [(777 + i, [s], root) for i in range(60)])
        X = np.concatenate([r[0] for r in res]); Y = np.concatenate([r[1] for r in res]).astype(np.int64)
        acc, conf = train.evaluate(m, X, Y, 'cpu')
        top = sorted([(int(conf[i, j]), gen.CLASSES[i] + '->' + gen.CLASSES[j]) for i in range(13) for j in range(13) if i != j], reverse=True)[:4]
        print(s, round(acc, 4), top)
