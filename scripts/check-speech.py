"""Independent ASR and CTC timing probe for the original, short benchmark lines.

Run after 'node --import tsx scripts/generate-narration.ts --benchmark'.
Needs numpy, scipy and onnxruntime. The English recognizer is cached locally,
never included in the app. No document, audio or telemetry is uploaded.
"""
import argparse
import hashlib
import itertools
import json
import re
import urllib.request
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
from scipy.signal import resample_poly
from scipy.special import log_softmax

CACHE = Path(__file__).resolve().parents[1] / '.cache' / 'speech'
URL = 'https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/a19f851b3d42865797e410752b4c570c871e4825/'
ASSETS = {
    'ctc.onnx': ('onnx/model_quantized.onnx', 'cd5040c147381580ed73258143dd8e0c28e800a09e74ee42ee2b3e8cb4d760a3'),
    'ctc-tokenizer.json': ('tokenizer.json', 'df57f576f5ef16a454ae2776dcc777ffef0bc824113043043b7218c829fc7405'),
}


def asset(name):
    path = CACHE / name
    filename, sha = ASSETS[name]
    if not path.exists():
        urllib.request.urlretrieve(URL + filename, path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
        raise ValueError('Invalid recognizer checksum for ' + name)
    return path


def word_errors(reference, actual):
    """Levenshtein distance at the word level, with no language model."""
    row = list(range(len(actual) + 1))
    for i, expected in enumerate(reference):
        previous, row = row, [i + 1]
        for j, observed in enumerate(actual):
            row.append(min(previous[j] + (expected != observed), previous[j + 1] + 1, row[j] + 1))
    return row[-1]


def align(logits, target):
    """CTC Viterbi path, including blanks and repeated-letter constraints."""
    count = 2 * len(target) + 1
    ids = np.zeros(count, dtype=int)
    ids[1::2] = target
    previous = np.full(count, -np.inf)
    previous[0] = 0
    skip = np.zeros(count, dtype=bool)
    skip[2:] = (ids[2:] != 0) & (ids[2:] != ids[:-2])
    choices = []
    for frame in log_softmax(logits, axis=1):
        advance = np.roll(previous, 1)
        advance[0] = -np.inf
        jump = np.where(skip, np.roll(previous, 2), -np.inf)
        options = np.stack((previous, advance, jump))
        choices.append(options.argmax(axis=0))
        previous = options.max(axis=0) + frame[ids]
    state = count - 2 + previous[-2:].argmax()
    if not np.isfinite(previous[state]):
        raise ValueError('CTC probe ended before the transcript')
    starts = np.zeros(len(target), dtype=int)
    for time in reversed(range(len(choices))):
        if state % 2:
            starts[state // 2] = time
        state -= choices[time][state]
    return starts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--folder', default='benchmark')
    args = parser.parse_args()
    folder = CACHE / args.folder
    traces = json.loads((folder / 'native.json').read_text(encoding='utf8'))
    vocab = json.loads(asset('ctc-tokenizer.json').read_text(encoding='utf8'))['model']['vocab']
    inv = {index: key for key, index in vocab.items() if index >= 4}
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    model = ort.InferenceSession(str(asset('ctc.onnx')), options, providers=['CPUExecutionProvider'])
    rows = []
    for line in traces['items']:
        name = line['file']
        with wave.open(str(folder / name), 'rb') as stream:
            assert stream.getframerate() == 24000 and stream.getnchannels() == 1
            samples = np.frombuffer(stream.readframes(stream.getnframes()), dtype='<i2')
        x = resample_poly(samples.astype(np.float32), 2, 3)
        x = (x - np.mean(x)) / np.sqrt(np.var(x) + 1e-7)
        logits = model.run(None, {'input_values': x[np.newaxis, :]})[0][0]
        recognized = ''.join(inv.get(k, '') for k, _ in itertools.groupby(logits.argmax(axis=1))).replace('|', ' ').split()
        words = [re.sub("[^A-Z']", '', token.upper()) for token in line['words']]
        reference = '|'.join(words)
        target = [vocab[c] for c in reference]
        frames = align(logits, target)
        # First character spikes are an acoustic proxy. Frame stride 320
        # samples, receptive field 400 samples. Omit the clip origin.
        indices = [i + 1 for i, c in enumerate(reference) if c == '|']
        observed = (frames[indices] * 320 + 200) / 16
        predicted = np.array(line['starts'][1:], dtype=np.float64) / 24
        errors = np.round(predicted - observed, 2)
        rows.append(dict(
            file=name, voice=line['voice'], n=len(words), edits=word_errors(words, recognized),
            transcript=' '.join(recognized), reference=' '.join(words), error_ms=errors.tolist(),
        ))
    summary = {}
    for voice in sorted(set(row['voice'] for row in rows)):
        group = [row for row in rows if row['voice'] == voice]
        errors = np.array([value for row in group for value in row['error_ms']])
        edits = sum(row['edits'] for row in group)
        n = sum(row['n'] for row in group)
        summary[voice] = dict(
            edits=edits, words=n, word_error_rate=round(edits / n, 4), boundaries=len(errors),
            median_signed_ms=round(float(np.median(errors)), 1),
            median_abs_ms=round(float(np.median(abs(errors))), 1),
            p95_abs_ms=round(float(np.percentile(abs(errors), 95)), 1),
            under_50_fraction=round(float(np.mean(abs(errors) < 50)), 4),
        )
    print(json.dumps(summary, indent=2))
    (folder / 'ctc.json').write_text(json.dumps(dict(summary=summary, rows=rows), indent=2), encoding='utf8')


if __name__ == '__main__':
    main()
