"""Prepare a small human speech benchmark. Optional, see docs/IMPORTS.md."""
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
import json
import subprocess
import wave

import pyarrow.parquet as pq


cache = Path(__file__).resolve().parents[2] / '.cache/ingest'
source = cache / 'librispeech-asr.parquet'
if sha256(source.read_bytes()).hexdigest() != '4e69a06fa5edc90921e5e7e39a7084881f8b3ed9c805c574f4f39c6fde27c603':
    raise ValueError('Unexpected LibriSpeech subset. Use the revision documented in docs/IMPORTS.md.')

# LibriSpeech ASR corpus by Panayotov, Chen, Povey and Khudanpur (CC BY 4.0).
# Each full chapter is a concatenation of the supplied utterances in corpus
# order. The source has already been segmented. Do not assume silence between
# adjacent files represents a measured pause from an original recording.
groups = defaultdict(list)
for i, row in enumerate(pq.read_table(source).to_pylist()):
    path = f'libri-{i:03}.flac'
    audio = row['audio']['bytes']
    if not audio.startswith(b'fLaC'):
        raise ValueError('A validation sample did not contain FLAC data.')
    (cache / path).write_bytes(audio)
    groups[int(row['chapter_id'])].append((path, row['text']))

recordings = []
for chapter, rows in groups.items():
    inputs = [arg for name, _ in rows for arg in ('-i', name)]
    output = f'chapter-{chapter}.wav'
    command = [
        'ffmpeg', '-nostdin', '-hide_banner', '-v', 'error', '-y', *inputs,
        '-filter_complex', f'concat=n={len(rows)}:v=0:a=1',
        '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', output,
    ]
    subprocess.run(command, cwd=cache, check=True)
    with wave.open(str(cache / output)) as audio:
        seconds = audio.getnframes() / audio.getframerate()
    recordings.append({
        'file': output, 'segments': len(rows), 'seconds': seconds,
        'reference': ' '.join(text for _, text in rows),
    })
    print(output, len(rows), 'segments,', round(seconds, 2), 's')

(cache / 'librispeech.json').write_text(json.dumps(recordings), encoding='utf-8')
