import { getSupabaseClient } from '@/lib/supabase';

export type DeepSafeModelId = 'npr_deepfakedetection' | 'universalfakedetect';
export type DeepSafeAssessment =
  | 'possible_ai_generated'
  | 'non_flagged_consistent'
  | 'inconclusive'
  | 'analysis_failed';
export type DeepSafeProcessingStatus = 'completed' | 'partial' | 'failed';

export interface DeepSafeModelResult {
  model_id: DeepSafeModelId;
  model_name: string;
  model_version: string;
  status: 'completed' | 'failed' | 'not_configured' | 'unavailable';
  score: number | null;
  score_meaning: string;
  threshold: number;
  classification: 'fake' | 'real' | null;
  inference_time_seconds: number | null;
  raw_output: unknown;
  error: string | null;
}

export interface DeepSafeImageAnalysis {
  provider: 'DeepSafe';
  provider_revision: string;
  analysis_version: string;
  investigation_id: string;
  evidence_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  image: {
    mime_type: string;
    format: string;
    width: number;
    height: number;
    sha256: string;
  };
  models: Record<DeepSafeModelId, DeepSafeModelResult>;
  ensemble: {
    method: string;
    assessment: DeepSafeAssessment;
    fake_votes: number;
    total_votes: number;
    score: null;
    observations: string[];
  };
  processing_status: DeepSafeProcessingStatus;
  duration_ms: number;
  analyzed_at: string;
  error_detail: string | null;
}

export interface DeepSafeModelHealth {
  status: 'available' | 'unavailable' | 'not_configured';
  model_name: string;
  model_version: string;
  loaded: boolean;
}

export interface DeepSafeHealth {
  available: boolean;
  models: Record<DeepSafeModelId, DeepSafeModelHealth>;
}

export class DeepSafeRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'DeepSafeRequestError';
    this.status = status;
  }
}

const MODEL_IDS: DeepSafeModelId[] = ['npr_deepfakedetection', 'universalfakedetect'];
const ASSESSMENTS: DeepSafeAssessment[] = [
  'possible_ai_generated',
  'non_flagged_consistent',
  'inconclusive',
  'analysis_failed',
];
const PROCESSING_STATUSES: DeepSafeProcessingStatus[] = ['completed', 'partial', 'failed'];
const MODEL_STATUSES: DeepSafeModelResult['status'][] = [
  'completed',
  'failed',
  'not_configured',
  'unavailable',
];
const HEALTH_STATUSES: DeepSafeModelHealth['status'][] = [
  'available',
  'unavailable',
  'not_configured',
];

function isOneOf<T extends readonly string[]>(value: unknown, values: T): value is T[number] {
  return typeof value === 'string' && values.some((candidate) => candidate === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function getFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeModelResult(value: unknown, expectedId: DeepSafeModelId): DeepSafeModelResult {
  if (!isRecord(value) || value.model_id !== expectedId) {
    throw new Error(`DeepSafe returned an invalid ${expectedId} model result.`);
  }
  const status = value.status;
  if (!isOneOf(status, MODEL_STATUSES)) {
    throw new Error(`DeepSafe returned an invalid status for ${expectedId}.`);
  }
  const score = value.score;
  const classification = value.classification;
  if (
    status === 'completed' &&
    (
      typeof score !== 'number' ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 1 ||
      (classification !== 'fake' && classification !== 'real')
    )
  ) {
    throw new Error(`DeepSafe returned an invalid score or classification for ${expectedId}.`);
  }
  return {
    model_id: expectedId,
    model_name: getString(value.model_name, expectedId),
    model_version: getString(value.model_version, 'unknown'),
    status,
    score: typeof score === 'number' && Number.isFinite(score) ? score : null,
    score_meaning: getString(value.score_meaning, 'Uncalibrated model score; not a probability of image origin.'),
    threshold: getFiniteNumber(value.threshold, 0.5),
    classification: classification === 'fake' || classification === 'real' ? classification : null,
    inference_time_seconds: getFiniteNumber(value.inference_time_seconds, -1) >= 0
      ? getFiniteNumber(value.inference_time_seconds)
      : null,
    raw_output: value.raw_output ?? null,
    error: typeof value.error === 'string' && value.error ? value.error : null,
  };
}

export function parseDeepSafeAnalysis(value: unknown): DeepSafeImageAnalysis {
  if (!isRecord(value) || !isRecord(value.image) || !isRecord(value.models) || !isRecord(value.ensemble)) {
    throw new Error('DeepSafe returned an invalid analysis response.');
  }
  const image = value.image;
  const rawModels = value.models;
  const ensemble = value.ensemble;
  const assessment = ensemble.assessment;
  const processingStatus = value.processing_status;
  if (!isOneOf(assessment, ASSESSMENTS)) {
    throw new Error('DeepSafe returned an unsupported ensemble assessment.');
  }
  if (!isOneOf(processingStatus, PROCESSING_STATUSES)) {
    throw new Error('DeepSafe returned an unsupported processing status.');
  }
  if (
    typeof image.sha256 !== 'string' ||
    !/^[a-f\d]{64}$/i.test(image.sha256) ||
    typeof image.width !== 'number' ||
    typeof image.height !== 'number' ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width <= 0 ||
    image.height <= 0
  ) {
    throw new Error('DeepSafe returned invalid image metadata or SHA-256.');
  }
  const observations = ensemble.observations;
  if (!Array.isArray(observations) || observations.some((item) => typeof item !== 'string')) {
    throw new Error('DeepSafe returned invalid plain-language observations.');
  }
  const models = Object.fromEntries(
    MODEL_IDS.map((modelId) => [modelId, normalizeModelResult(rawModels[modelId], modelId)]),
  ) as Record<DeepSafeModelId, DeepSafeModelResult>;

  return {
    provider: 'DeepSafe',
    provider_revision: getString(value.provider_revision, 'unknown'),
    analysis_version: getString(value.analysis_version, 'unknown'),
    investigation_id: getString(value.investigation_id),
    evidence_id: getString(value.evidence_id),
    file_name: getString(value.file_name),
    mime_type: getString(value.mime_type, getString(image.mime_type)),
    file_size: getFiniteNumber(value.file_size),
    image: {
      mime_type: getString(image.mime_type),
      format: getString(image.format),
      width: image.width,
      height: image.height,
      sha256: image.sha256,
    },
    models,
    ensemble: {
      method: getString(ensemble.method),
      assessment,
      fake_votes: getFiniteNumber(ensemble.fake_votes),
      total_votes: getFiniteNumber(ensemble.total_votes),
      score: null,
      observations,
    },
    processing_status: processingStatus,
    duration_ms: getFiniteNumber(value.duration_ms),
    analyzed_at: getString(value.analyzed_at, new Date().toISOString()),
    error_detail: typeof value.error_detail === 'string' ? value.error_detail : null,
  };
}

export function createFailedDeepSafeAnalysis(
  evidence: {
    investigationId: string;
    id: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    sha256Hash: string;
    width: number;
    height: number;
  },
  errorMessage: string,
): DeepSafeImageAnalysis {
  const models = {
    npr_deepfakedetection: {
      model_id: 'npr_deepfakedetection',
      model_name: 'NPR Deepfake Detection',
      model_version: '1.0.0',
      status: 'unavailable',
      score: null,
      score_meaning: 'No score was returned.',
      threshold: 0.5,
      classification: null,
      inference_time_seconds: null,
      raw_output: null,
      error: errorMessage,
    },
    universalfakedetect: {
      model_id: 'universalfakedetect',
      model_name: 'UniversalFakeDetect',
      model_version: '1.0.0',
      status: 'unavailable',
      score: null,
      score_meaning: 'No score was returned.',
      threshold: 0.5,
      classification: null,
      inference_time_seconds: null,
      raw_output: null,
      error: errorMessage,
    },
  } satisfies Record<DeepSafeModelId, DeepSafeModelResult>;
  return {
    provider: 'DeepSafe',
    provider_revision: '2285e8aaa30b2df0508d570172643d1cae40703f',
    analysis_version: '1.0.0',
    investigation_id: evidence.investigationId,
    evidence_id: evidence.id,
    file_name: evidence.fileName,
    mime_type: evidence.mimeType,
    file_size: evidence.fileSize,
    image: {
      mime_type: evidence.mimeType,
      format: evidence.mimeType === 'image/png' ? 'PNG' : 'JPEG',
      width: evidence.width,
      height: evidence.height,
      sha256: evidence.sha256Hash,
    },
    models,
    ensemble: {
      method: 'DeepSafe hard voting; unavailable because no model result was returned.',
      assessment: 'analysis_failed',
      fake_votes: 0,
      total_votes: 0,
      score: null,
      observations: ['No usable model output was returned; image analysis failed.'],
    },
    processing_status: 'failed',
    duration_ms: 0,
    analyzed_at: new Date().toISOString(),
    error_detail: errorMessage,
  };
}

async function getAccessToken(): Promise<string> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured. Sign-in is required for DeepSafe analysis.');
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('Sign in with a Supabase account before running DeepSafe analysis.');
  }
  return data.session.access_token;
}

async function parseResponse(response: Response): Promise<unknown> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DeepSafeRequestError(response.status, 'VexaLens returned an unreadable DeepSafe response.');
  }
  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : `DeepSafe request failed (HTTP ${response.status}).`;
    throw new DeepSafeRequestError(response.status, message);
  }
  return payload;
}

export async function analyzeDeepSafeEvidence(
  investigationId: string,
  evidenceId: string,
): Promise<DeepSafeImageAnalysis> {
  const accessToken = await getAccessToken();
  const response = await fetch('/api/forensics/deepsafe-image/analyze', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ investigationId, evidenceId }),
    signal: AbortSignal.timeout(35_000),
  });
  return parseDeepSafeAnalysis(await parseResponse(response));
}

export async function fetchDeepSafeHealth(): Promise<DeepSafeHealth> {
  const accessToken = await getAccessToken();
  const response = await fetch('/api/forensics/deepsafe-image/health', {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(7000),
  });
  const value = await parseResponse(response);
  if (!isRecord(value) || !isRecord(value.models)) {
    throw new Error('VexaLens returned an invalid DeepSafe health response.');
  }
  const healthModels = value.models;
  const models = Object.fromEntries(
    MODEL_IDS.map((modelId) => {
      const item = healthModels[modelId];
      if (!isRecord(item)) throw new Error(`DeepSafe health omitted ${modelId}.`);
      const status = item.status;
      if (!isOneOf(status, HEALTH_STATUSES)) {
        throw new Error(`DeepSafe health returned an invalid status for ${modelId}.`);
      }
      return [modelId, {
        status,
        model_name: getString(item.model_name, modelId),
        model_version: getString(item.model_version, 'unknown'),
        loaded: item.loaded === true,
      }];
    }),
  ) as Record<DeepSafeModelId, DeepSafeModelHealth>;
  return { available: value.available === true, models };
}
