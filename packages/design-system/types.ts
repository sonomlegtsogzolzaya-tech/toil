export type Evidence = {
  id: string;
  url: string;
  canonicalUrl?: string;
  domain: string;
  title: string;
  publisher?: string;
  publishedAt?: string;
  accessedAt: string;
  sourceTier: number;
  stance: string;
  excerpt: string;
  relevance?: number | null;
  freshnessFit?: number | null;
  provenanceNotes?: string;
};
export type Claim = {
  id: string;
  sessionId: string;
  originalText: string;
  normalizedClaim: string;
  videoTimestampMs: number;
  utteranceId?: string;
  speakerId?: string;
  speakerLabel?: string;
  language?: string;
  temporalContext?: { cutoffDate?: string };
  [key: string]: unknown;
};
export type Result = {
  claimId: string;
  status: string;
  verdict: string;
  conciseReasonMn: string;
  fullExplanationMn: string;
  evidence: Evidence[];
  missingEvidence: string[];
  createdAt: string;
  modelInfo?: { provider: string; model: string; promptVersion: string };
  confidence?: {
    claimExtraction: number | null;
    speakerAttribution: number;
    evidenceCoverage: number | null;
    verdictStability: number | null;
  };
  grounding?: {
    provider: 'google_search';
    searchSuggestionsHtml: string[];
    queries: string[];
    originalResponseText: string;
  };
  [key: string]: unknown;
};
export type PanelEvent =
  | {
      type: 'transcript';
      id: string;
      text: string;
      final: boolean;
      timestampMs: number;
      speakerId?: string;
      speakerLabel?: string;
      previousUtteranceId?: string;
    }
  | { type: 'claim'; claim: Claim; result: Result }
  | { type: 'status'; state: string; message?: string; transcriptionOnly?: boolean }
  | { type: 'active-speaker'; label?: string; choices?: string[] }
  | { type: 'remove-transcript'; id: string }
  | { type: 'check-retry'; id: string; available: boolean }
  | { type: 'level'; level: number };
export type Entry = { claim: Claim; result: Result; history: Result[]; note?: string };
export type PanelActions = {
  stop: () => void;
  finish?: () => Promise<void>;
  check: (text: string) => void;
  seek: (ms: number) => void;
  clear: () => void;
  settings?: () => void;
  saveSession?: () => Promise<number>;
  printSession?: (includeTranscript: boolean, claimId?: string) => Promise<void>;
  retryCheck?: (id: string) => Promise<boolean>;
  chooseSpeaker?: (label: string) => Promise<void>;
  labelSpeaker?: (id: string, label: string) => Promise<void>;
  position?: (x: number, y: number, width: number) => void;
};
