"""Local Mongolian CTC speech recognition. Model weights are never fabricated."""
from __future__ import annotations

import importlib.util
import io
import os
from pathlib import Path
import wave

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[2]
UPSTREAM = ROOT / ".upstream" / "mongolian-speech-recognition"
DEFAULT_MODEL = ROOT / ".models" / "tugstugi-wav2vec2"
SAMPLE_RATE = 16000


def device_for(requested: str) -> torch.device:
    if requested == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu")
    if requested == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA is unavailable on this server.")
    if requested == "mps" and not torch.backends.mps.is_available():
        raise RuntimeError("MPS is unavailable on this machine.")
    return torch.device(requested)


def read_wav(data: bytes) -> np.ndarray:
    with wave.open(io.BytesIO(data), "rb") as source:
        if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, SAMPLE_RATE):
            raise ValueError("Expected mono 16-bit PCM WAV at 16 kHz.")
        frames = source.getnframes()
        if frames < 1 or frames > SAMPLE_RATE * 15:
            raise ValueError("Audio must be between zero and 15 seconds.")
        pcm = source.readframes(frames)
        if len(pcm) != frames * 2:
            raise ValueError("Incomplete WAV.")
    return np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot import {path.name}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def legacy_model():
    if not (UPSTREAM / "models" / "crnn.py").is_file():
        raise FileNotFoundError("Run the legacy repository setup first.")
    crnn = load_module("toil_upstream_crnn", UPSTREAM / "models" / "crnn.py")
    dataset = load_module("toil_upstream_mbspeech", UPSTREAM / "datasets" / "mb_speech.py")
    return crnn.Speech2TextCRNN(dataset.vocab), dataset.vocab


def legacy_features(samples: np.ndarray) -> torch.Tensor:
    """The upstream 32-bin CRNN log-mel transform, with zero-variance guard."""
    import librosa

    samples = np.pad(samples, (0, max(0, 512 - len(samples))))
    emphasized = np.concatenate((samples[:1], samples[1:] - 0.97 * samples[:-1]))
    magnitude = np.abs(librosa.stft(emphasized, n_fft=512, win_length=320, hop_length=160, center=False))
    mel = librosa.filters.mel(sr=SAMPLE_RATE, n_fft=512, n_mels=32, fmin=0, fmax=8000, htk=False)
    features = np.log(mel @ (magnitude * magnitude) + 1e-20)
    return torch.from_numpy(((features - features.mean()) / max(float(features.std()), 1e-8)).astype(np.float32))


def greedy_ctc(ids: list[int], vocab: str) -> str:
    previous = -1
    decoded = []
    for value in ids:
        if value != previous and value != 0:
            decoded.append(vocab[value])
        previous = value
    return "".join(decoded).strip()


class Engine:
    def __init__(self, model_path: Path, architecture: str, device: str):
        self.device = device_for(device)
        self.architecture = architecture
        self.processor = None
        self.vocab = ""
        torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
        if architecture == "crnn":
            if not model_path.is_file():
                raise FileNotFoundError("A trained CRNN checkpoint is required.")
            self.model, self.vocab = legacy_model()
            weights = torch.load(model_path, map_location="cpu", weights_only=True)
            state = weights.get("state_dict", weights)
            self.model.load_state_dict({key.removeprefix("module."): value for key, value in state.items()}, strict=True)
            self.model_name = "tugstugi CRNN"
        else:
            if not model_path.is_dir() or not any((model_path / w).is_file() for w in ("pytorch_model.bin", "model.safetensors")):
                raise FileNotFoundError("Download the Mongolian wav2vec2 checkpoint first.")
            from transformers import AutoModelForCTC, AutoProcessor

            self.processor = AutoProcessor.from_pretrained(model_path, local_files_only=True)
            self.model = AutoModelForCTC.from_pretrained(model_path, local_files_only=True)
            self.model_name = "tugstugi/wav2vec2-large-xlsr-53-mongolian"
        self.model.eval()
        try:
            self.model.to(self.device)
        except RuntimeError:
            if self.device.type not in ("mps", "cuda"):
                raise
            self.device = torch.device("cpu")
            self.model.to(self.device)

    def _decode(self, samples: np.ndarray) -> str:
        with torch.inference_mode():
            if self.architecture == "crnn":
                inputs = legacy_features(samples).unsqueeze(0).to(self.device)
                ids = self.model(inputs).argmax(-1).squeeze(1).cpu().tolist()
                return greedy_ctc(ids, self.vocab)
            inputs = self.processor(samples, sampling_rate=SAMPLE_RATE, return_tensors="pt")
            logits = self.model(input_values=inputs.input_values.to(self.device)).logits
            return self.processor.batch_decode(logits.argmax(-1).cpu())[0].strip()

    def transcribe(self, samples: np.ndarray) -> str:
        if len(samples) < SAMPLE_RATE // 10 or float(np.sqrt(np.mean(samples ** 2))) < 0.003:
            return ""
        try:
            return self._decode(samples)
        except RuntimeError:
            if self.device.type not in ("mps", "cuda"):
                raise
            self.device = torch.device("cpu")
            self.model.to(self.device)
            return self._decode(samples)
