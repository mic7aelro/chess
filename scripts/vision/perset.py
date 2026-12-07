import sys, numpy as np, torch
sys.path.insert(0, 'scripts')
import gen, train
from multiprocessing import Pool
if __name__ == '__main__':
    model_path, width = sys.argv[1], int(sys.argv[2])
    sets = sys.argv[3].split(',')
    m = train.Net(width); m.load_state_dict(torch.load(model_path)); m.eval()
    for s in sets:
        with Pool(12) as p:
            res = p.map(gen.render, [(777 + i, [s], 'data/pieces_png') for i in range(60)])
        X = np.concatenate([r[0] for r in res]); Y = np.concatenate([r[1] for r in res]).astype(np.int64)
        gen._pieces.clear()
        acc, conf = train.evaluate(m, X, Y, 'cpu')
        top = sorted([(int(conf[i, j]), gen.CLASSES[i] + '->' + gen.CLASSES[j]) for i in range(13) for j in range(13) if i != j], reverse=True)[:4]
        print(s, round(acc, 4), top)
