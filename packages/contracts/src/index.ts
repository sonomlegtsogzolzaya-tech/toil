import { z } from 'zod';

export const VerdictSchema = z.enum([
  'SUPPORTED',
  'MOSTLY_SUPPORTED',
  'MIXED_OR_MISLEADING',
  'CONTRADICTED',
  'INSUFFICIENT_EVIDENCE',
]);
export type Verdict = z.infer<typeof VerdictSchema>;
export const verdictLabels: Record<Verdict, string> = {
  SUPPORTED: 'Нотолгоогоор дэмжигдэв',
  MOSTLY_SUPPORTED: 'Ихэнхдээ зөв',
  MIXED_OR_MISLEADING: 'Контекст дутуу',
  CONTRADICTED: 'Нотолгоотой зөрчилдөв',
  INSUFFICIENT_EVIDENCE: 'Нотолгоо хүрэлцэхгүй',
};
export const DateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Invalid calendar date');
export function isSafeSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !/^(localhost|.*\.localhost|.*\.local|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\]|0\.0\.0\.0)$/i.test(
        url.hostname,
      ) &&
      url.hostname.includes('.')
    );
  } catch {
    return false;
  }
}
export const SafeSourceUrlSchema = z
  .string()
  .url()
  .max(2000)
  .refine(isSafeSourceUrl, 'Public HTTPS source required');
const fraction = z.number().min(0).max(1);
export const ClaimSchema = z
  .object({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    utteranceId: z.string().optional(),
    speakerId: z.string().optional(),
    speakerLabel: z.string().optional(),
    originalText: z.string().min(1).max(4000),
    normalizedClaim: z.string().min(1).max(4000),
    language: z.enum(['mn', 'en', 'mixed']),
    checkworthiness: fraction,
    claimType: z.enum([
      'numeric',
      'historical',
      'legal',
      'policy',
      'scientific',
      'record',
      'other',
    ]),
    entities: z.array(
      z.object({ text: z.string(), canonical: z.string().optional(), type: z.string() }),
    ),
    temporalContext: z
      .object({
        spokenAt: z.string().optional(),
        refersTo: z.string().optional(),
        cutoffDate: DateOnlySchema.optional(),
      })
      .optional(),
    videoTimestampMs: z.number().min(0),
  })
  .strict();
export type Claim = z.infer<typeof ClaimSchema>;
export const EvidenceItemSchema = z
  .object({
    id: z.string(),
    url: SafeSourceUrlSchema,
    canonicalUrl: SafeSourceUrlSchema,
    domain: z.string(),
    title: z.string().min(1).max(500),
    publisher: z.string().optional(),
    publishedAt: DateOnlySchema.optional(),
    accessedAt: z.string(),
    sourceTier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    stance: z.enum(['supports', 'contradicts', 'context', 'unclear']),
    excerpt: z.string().max(1500),
    relevance: fraction.nullable(),
    freshnessFit: fraction.nullable(),
    provenanceNotes: z.string().optional(),
  })
  .strict();
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;
export const FactCheckResultSchema = z
  .object({
    claimId: z.string(),
    status: z.enum(['provisional', 'grounded', 'revised', 'unavailable']),
    verdict: VerdictSchema,
    conciseReasonMn: z.string().max(1000),
    fullExplanationMn: z.string().max(6000),
    evidence: z.array(EvidenceItemSchema).max(12),
    missingEvidence: z.array(z.string()).max(12),
    confidence: z.object({
      claimExtraction: fraction.nullable(),
      speakerAttribution: fraction,
      evidenceCoverage: fraction.nullable(),
      verdictStability: fraction.nullable(),
    }),
    modelInfo: z.object({ provider: z.string(), model: z.string(), promptVersion: z.string() }),
    createdAt: z.string(),
    demo: z.boolean().optional(),
    durationMs: z.number().optional(),
    revision: z.number().int().positive().default(1),
    grounding: z
      .object({
        provider: z.literal('google_search'),
        searchSuggestionsHtml: z.array(z.string().max(60000)).max(5),
        queries: z.array(z.string().max(500)).max(20),
        originalResponseText: z.string().max(20000),
      })
      .strict()
      .optional(),
  })
  .strict();
export type FactCheckResult = z.infer<typeof FactCheckResultSchema>;
export const CheckRecordSchema = z
  .object({ claim: ClaimSchema, result: FactCheckResultSchema })
  .strict();
export type CheckRecord = z.infer<typeof CheckRecordSchema>;
export const SourceTitleSchema = z.string().trim().min(1).max(180);
export const ContinuationSchema = z
  .object({
    text: z.string().trim().min(1).max(500),
    utteranceId: z.string().min(1).max(200),
    videoTimestampMs: z.number().min(0).max(1e10),
  })
  .strict();
export const CheckRequestSchema = z
  .object({
    text: z.string().trim().min(3).max(4000),
    sessionId: z.string().min(1).max(100),
    extractClaims: z.boolean().optional(),
    sourceTitle: SourceTitleSchema.optional(),
    continuation: ContinuationSchema.optional(),
    precedingTurns: z.array(z.string().trim().min(1).max(500)).max(4).optional(),
    videoTimestampMs: z.number().min(0).max(1e10).default(0),
    cutoffDate: DateOnlySchema.optional(),
    mode: z.enum(['demo', 'live']).default('demo'),
  })
  .strict();
export type CheckRequest = z.infer<typeof CheckRequestSchema>;
export const TranslationRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(4000),
    language: z.enum(['mn', 'en', 'auto']).default('auto'),
  })
  .strict();
export type TranslationRequest = z.infer<typeof TranslationRequestSchema>;
export const TranslationResponseSchema = z
  .object({
    translation: z.string().trim().min(1).max(8000).nullable(),
    durationMs: z.number().int().min(0),
  })
  .strict();
export type TranslationResponse = z.infer<typeof TranslationResponseSchema>;
export type CheckResponse =
  CheckRecord | { skipped: true; reason: 'not-check-worthy' | 'duplicate' };
export const CheckEventSchema = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('provisional'), claim: ClaimSchema, result: FactCheckResultSchema })
    .strict(),
  z
    .object({ type: z.literal('result'), claim: ClaimSchema, result: FactCheckResultSchema })
    .strict(),
  z.object({ type: z.literal('skipped'), reason: z.string() }).strict(),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string() }).strict(),
]);
export type CheckEvent = z.infer<typeof CheckEventSchema>;
export const AudioStartSchema = z
  .object({
    type: z.literal('start'),
    language: z.enum(['mn', 'en', 'auto']),
    token: z.string().max(300).optional(),
  })
  .strict();
export type TranscriptEvent =
  | { type: 'ready'; gracefulLimit?: true }
  | { type: 'session.ending' }
  | {
      type: 'transcript.delta';
      itemId: string;
      delta: string;
      replace?: boolean;
      segmentId?: string;
    }
  | { type: 'transcript.skipped'; itemId?: string; segmentId?: string }
  | {
      type: 'transcript.final';
      itemId: string;
      segmentId?: string;
      text: string;
      previousItemId?: string;
      speakerId?: string;
      speakerLabel: string;
      speakerConfidence: 0;
    }
  | { type: 'error'; code: string; message: string };
