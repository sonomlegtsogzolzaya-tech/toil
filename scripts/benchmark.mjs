import { readFile, writeFile, mkdir } from 'node:fs/promises';
import {
  checkWorthiness,
  normalizeTranscript,
} from '../.test-build/packages/mongolian-nlp/src/index.js';
const dataset = JSON.parse(await readFile('tests/benchmark/fixtures/claims.json', 'utf8'));
const cases = dataset.cases.map((c) => ({
  ...c,
  observedCheckWorthiness: checkWorthiness(normalizeTranscript(c.inputText).normalized).worthy,
}));
const missed = cases.filter((c) => c.observedCheckWorthiness !== c.expectedCheckWorthiness);
const report = {
  at: new Date().toISOString(),
  purpose: 'Authored detection-policy agreement; no factual accuracy or voice/latency verification',
  total: cases.length,
  matched: cases.length - missed.length,
  misclassifications: missed.map((c) => ({
    id: c.id,
    input: c.inputText,
    expected: c.expectedCheckWorthiness,
    actual: c.observedCheckWorthiness,
  })),
  factualGoldAdjudicated: 0,
};
await mkdir('test-results', { recursive: true });
await writeFile('test-results/benchmark-policy.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
