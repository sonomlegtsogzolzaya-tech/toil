"""Evaluate actual WAV recognition against independently supplied FLEURS references."""
import argparse
import io
import json
import re
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import wave


def words(text):
    return re.findall(r'[^\W_]+', text.lower(), flags=re.UNICODE)


def distance(reference, hypothesis):
    previous = list(range(len(hypothesis) + 1))
    for index, token in enumerate(reference, 1):
        current = [index]
        for j, other in enumerate(hypothesis, 1):
            current.append(min(previous[j] + 1, current[j-1] + 1, previous[j-1] + (token != other)))
        previous = current
    return previous[-1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--wav-directory', type=Path, required=True)
    parser.add_argument('--references', type=Path, required=True)
    parser.add_argument('--port', type=int, default=8790)
    args = parser.parse_args()
    endpoint = f'http://127.0.0.1:{args.port}'
    with urlopen(endpoint + '/health', timeout=5) as response:
        health = json.load(response)
    if not health['ready']:
        raise RuntimeError(health['error'])
    references = {}
    for line in args.references.read_text(encoding='utf-8').splitlines():
        columns = line.split('\t')
        if len(columns) >= 4:
            references[columns[1]] = columns[3]

    def recognize(payload):
        request = Request(endpoint + '/transcribe', data=payload, headers={'Content-Type': 'audio/wav'})
        with urlopen(request, timeout=60) as response:
            return json.load(response)

    count = total_words = errors = 0
    for path in sorted(args.wav_directory.glob('*.wav')):
        if path.name not in references:
            continue
        reference = references[path.name]
        result = recognize(path.read_bytes())
        if not result['text'].strip():
            raise RuntimeError(f'No speech recognized for {path.name}')
        count += 1
        total_words += len(words(reference))
        errors += distance(words(reference), words(result['text']))
        print(json.dumps({'file': path.name, 'reference': reference, **result}, ensure_ascii=False), flush=True)
    if not count:
        raise RuntimeError('No matching labeled recordings.')
    print(f'{count} recordings; aggregate WER {errors / total_words:.1%}', flush=True)
    silent = io.BytesIO()
    with wave.open(silent, 'wb') as wav:
        wav.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
        wav.writeframes(bytes(32000))
    assert recognize(silent.getvalue())['text'] == '', 'Silence must not create a transcript'
    try:
        recognize(b'Invalid audio ' * 10)
    except HTTPError as exc:
        assert exc.code == 400, exc.code
    else:
        raise RuntimeError('Invalid audio must be rejected')
    print('Silence and invalid audio checks passed.', flush=True)


if __name__ == '__main__':
    main()
