"""Trains the little network that reads a number drawn inside a circle.

    python -I scripts/train-digits.py <folder with pendigits-orig.tra and .tes>

Data: E. Alpaydin and F. Alimoglu, "Pen-Based Recognition of Handwritten
Digits", UCI Machine Learning Repository, CC BY 4.0. 44 people wrote it. The
test set is the 14 of them who wrote nothing in the training set, so the score
printed here is for handwriting the network has never seen.

Writes src/shared/digitModel.ts, and tests/digits.json with digits from the
test set, picked at random and not for being easy.
"""
import base64, json, os, re, sys
import numpy as np
from sklearn.neural_network import MLPClassifier

SIDE, EDGE, SOFT, HIDDEN = 16, 1.5, 0.7, 40
HERE = os.path.dirname(os.path.abspath(__file__))
rng = np.random.default_rng(7)


def load(path):
    digits, strokes, label, pen = [], [], None, None
    for line in open(path, encoding='latin-1'):
        line = line.strip()
        if line.startswith('.SEGMENT'):
            if label is not None and strokes:
                digits.append((label, strokes))
            label, strokes, pen = int(re.search(r'"(\d)"', line).group(1)), [], None
        elif line.startswith('.PEN_DOWN'):
            pen = []
        elif line.startswith('.PEN_UP'):
            if pen:
                strokes.append(np.array(pen, float))
            pen = None
        elif pen is not None and re.match(r'^-?\d+\s+-?\d+$', line):
            x, y = line.split()
            pen.append((int(x), -int(y)))  # the tablet's y grows upwards
    if label is not None and strokes:
        digits.append((label, strokes))
    return digits


ys, xs = np.mgrid[0:SIDE, 0:SIDE]
CELLS = np.stack([xs.ravel() + 0.5, ys.ravel() + 0.5], 1)


def picture(strokes):
    """How near each cell of a 16x16 grid is to the ink. digits.ts does the same."""
    every = np.concatenate(strokes)
    low, high = every.min(0), every.max(0)
    scale = (SIDE - 2 * EDGE) / max((high - low).max(), 1e-6)
    middle = (low + high) / 2
    near = np.full(len(CELLS), np.inf)
    for stroke in strokes:
        p = (stroke - middle) * scale + SIDE / 2
        a, b = (p[:-1], p[1:]) if len(p) > 1 else (p, p)
        along = b - a
        size = np.maximum((along ** 2).sum(1), 1e-9)
        t = np.clip(((CELLS[:, None] - a) * along).sum(2) / size, 0, 1)
        gap = CELLS[:, None] - (a + t[..., None] * along)
        near = np.minimum(near, (gap ** 2).sum(2).min(1))
    return np.exp(-near / (2 * SOFT ** 2))


def bend(strokes):
    """The same digit as someone else might have written it, with a mouse."""
    turn, lean = rng.normal(0, 0.13), rng.normal(0, 0.16)
    wide = np.exp(rng.normal(0, 0.14))
    m = np.array([[np.cos(turn), -np.sin(turn)], [np.sin(turn), np.cos(turn)]]) @ np.array([[wide, lean], [0, 1]])
    size = np.ptp(np.concatenate(strokes), axis=0).max()
    out = []
    for stroke in strokes:
        shake = rng.normal(0, size * 0.012, stroke.shape)
        out.append((stroke + shake) @ m.T)
    return out


train, test = load(os.path.join(sys.argv[1], 'pendigits-orig.tra')), load(os.path.join(sys.argv[1], 'pendigits-orig.tes'))
print(len(train), 'to learn from,', len(test), 'by other people to test on')
X = [picture(s) for _, s in train] + [picture(bend(s)) for _ in range(3) for _, s in train]
y = [d for d, _ in train] * 4
Xt, yt = np.array([picture(s) for _, s in test]), np.array([d for d, _ in test])
net = MLPClassifier((HIDDEN,), alpha=3e-3, batch_size=256, learning_rate_init=2e-3, max_iter=45, random_state=7, tol=0)
import warnings; warnings.filterwarnings('ignore')
net.fit(np.array(X), np.array(y))


def pack(values):
    top = float(np.abs(values).max())
    return base64.b64encode(np.round(values / top * 127).astype(np.int8).tobytes()).decode(), top / 127


def forward(x):
    out = x
    for i, (w, b) in enumerate(zip(net.coefs_, net.intercepts_)):
        (wq, ws), (bq, bs) = pack(w), pack(b)
        w8 = np.frombuffer(base64.b64decode(wq), np.int8).reshape(w.shape) * ws
        b8 = np.frombuffer(base64.b64decode(bq), np.int8) * bs
        out = out @ w8 + b8
        if i == 0:
            out = np.maximum(out, 0)
    e = np.exp(out - out.max(1, keepdims=True))
    return e / e.sum(1, keepdims=True)


chance = forward(Xt)
guess, sure = chance.argmax(1), chance.max(1)
print(f'accuracy on unseen writers: {(guess == yt).mean():.4f}')
for line in (0.6, 0.8, 0.9):
    kept = sure >= line
    print(f'  when at least {line} sure: answers {kept.mean():.3f} of them, right {(guess == yt)[kept].mean():.4f}')
print('  by digit', {d: round(float((guess == yt)[yt == d].mean()), 3) for d in range(10)})

layers = []
for w, b in zip(net.coefs_, net.intercepts_):
    (wq, ws), (bq, bs) = pack(w), pack(b)
    layers.append({'inputs': w.shape[0], 'outputs': w.shape[1], 'weights': wq, 'scale': ws, 'bias': bq, 'biasScale': bs})
with open(os.path.join(HERE, '..', 'src', 'shared', 'digitModel.ts'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('// Written by scripts/train-digits.py. Not meant to be edited by hand.\n')
    f.write(f'export const SIDE = {SIDE}\nexport const EDGE = {EDGE}\nexport const SOFT = {SOFT}\n')
    f.write('export const LAYERS = ' + json.dumps(layers, indent=2) + '\n')

some = rng.choice(len(test), 300, replace=False)
json.dump([{'digit': int(yt[i]), 'read': int(guess[i]), 'strokes': [s.astype(int).tolist() for s in test[i][1]]} for i in some],
          open(os.path.join(HERE, '..', 'tests', 'digits.json'), 'w'), separators=(',', ':'))
