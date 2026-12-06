"""Train the original upstream CRNN with PyTorch CTC on licensed MBSpeech-format data."""
import argparse
import csv
from pathlib import Path
import random

import librosa
import torch
from engine import legacy_features, legacy_model, SAMPLE_RATE


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--epochs', type=int, default=50)
    parser.add_argument('--seed', type=int, default=42)
    args = parser.parse_args()
    torch.manual_seed(args.seed)
    model, vocab = legacy_model()
    # CPU CTC is supported consistently on Apple Silicon, unlike MPS CTC.
    torch.set_num_threads(4)
    records = []
    with (args.dataset / 'metadata.csv').open(encoding='utf-8') as source:
        for row in csv.reader(source, delimiter='|'):
            if len(row) < 3:
                continue
            try:
                duration = float(row[1])
            except ValueError:
                continue
            target = [vocab.index(c) for c in row[2].lower() if c in vocab[1:]]
            path = args.dataset / 'wavs' / (row[0] + '.wav')
            if 1.5 <= duration <= 15 and target and path.is_file():
                records.append((path, target))
    if len(records) < 20:
        raise ValueError('At least 20 labeled recordings are required for a smoke run; use the full corpus for meaningful training.')
    random.Random(args.seed).shuffle(records)
    boundary = max(1, len(records) // 10)
    validation, training = records[:boundary], records[boundary:]
    optimizer = torch.optim.Adam(model.parameters(), lr=1e-4)
    ctc = torch.nn.CTCLoss(blank=0, zero_infinity=False)

    def loss_for(record):
        path, target = record
        audio, _ = librosa.load(path, sr=SAMPLE_RATE, mono=True)
        features = legacy_features(audio).unsqueeze(0)
        scores = model(features).log_softmax(2)
        minimum = len(target) + sum(x == y for x, y in zip(target, target[1:]))
        if minimum > scores.size(0):
            return None
        return ctc(scores, torch.tensor(target), torch.tensor([scores.size(0)]), torch.tensor([len(target)]))

    best = float('inf')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    for epoch in range(args.epochs):
        model.train()
        random.Random(args.seed + epoch).shuffle(training)
        total, count = 0.0, 0
        for record in training:
            optimizer.zero_grad()
            loss = loss_for(record)
            if loss is None or not torch.isfinite(loss):
                continue
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            optimizer.step()
            total += loss.item()
            count += 1
        model.eval()
        with torch.no_grad():
            losses = [loss_for(record) for record in validation]
            values = [loss.item() for loss in losses if loss is not None and torch.isfinite(loss)]
        if not values or not count:
            raise RuntimeError('No usable training or validation records.')
        score = sum(values) / len(values)
        print(f'epoch {epoch + 1}: train CTC={total/count:.4f}; validation CTC={score:.4f}', flush=True)
        if score < best:
            best = score
            torch.save({'state_dict': model.state_dict(), 'validation_ctc': best, 'epoch': epoch + 1}, args.output)


if __name__ == '__main__':
    main()
