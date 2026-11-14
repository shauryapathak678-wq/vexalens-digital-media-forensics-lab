import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { EvidenceItem, Investigation } from '@/types/forensics';
import { calculateEvidenceHashes } from '@/lib/forensics/crypto';
import { extractMediaMetadata } from '@/lib/forensics/metadata';
import { generateThumbnail } from '@/lib/forensics/image';
import {
  analyzeDeepSafeEvidence,
  createFailedDeepSafeAnalysis,
  DeepSafeImageAnalysis,
  DeepSafeModelId,
  DeepSafeModelResult,
  DeepSafeHealth,
  fetchDeepSafeHealth,
} from '@/lib/forensics/deepsafeImageDetector';
import { downloadDeepSafeImageReport } from '@/lib/forensics/deepsafeImageReport';
import {
  syncFetchDeepSafeImageDetectionHistory,
  syncSaveDeepSafeImageDetection,
} from '@/lib/supabase-sync';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  FileImage,
  FileText,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react';

type AddEvidence = (
  item: Omit<EvidenceItem, 'id' | 'createdAt'>,
  file: File | Blob,
  hashesPromise: Promise<{ sha256: string; md5: string }>,
) => Promise<EvidenceItem>;

interface AIImageDeepfakeLabProps {
  evidenceList: EvidenceItem[];
  selectedItem?: EvidenceItem;
  investigations: Investigation[];
  currentCase?: Investigation;
  onSelectEvidence: (item: EvidenceItem) => void;
  onAddEvidence: AddEvidence;
}

const MODEL_NAMES: Record<DeepSafeModelId, string> = {
  npr_deepfakedetection: 'NPR Deepfake Detection',
  universalfakedetect: 'UniversalFakeDetect',
};

const assessmentLabels: Record<DeepSafeImageAnalysis['ensemble']['assessment'], string> = {
  possible_ai_generated: 'Possible AI-generated or manipulated',
  non_flagged_consistent: 'More consistent with non-flagged photographic content',
  inconclusive: 'Inconclusive',
  analysis_failed: 'Analysis failed',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readImageDimensions(fileOrUrl: File | string): Promise<{ width: number; height: number }> {
  const image = new Image();
  const objectUrl = typeof fileOrUrl === 'string' ? null : URL.createObjectURL(fileOrUrl);
  const source = objectUrl || fileOrUrl as string;
  return new Promise((resolve, reject) => {
    image.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        reject(new Error('The image dimensions could not be read.'));
        return;
      }
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(new Error('The browser could not decode this image.'));
    };
    image.src = source;
  });
}

function statusStyle(status: string): string {
  if (status === 'completed' || status === 'available') {
    return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
  }
  if (status === 'failed' || status === 'unavailable') {
    return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
  }
  if (status === 'not_configured') {
    return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
  }
  return 'border-slate-600 bg-slate-800 text-slate-300';
}

function ModelResultCard({
  result,
  running,
}: {
  result?: DeepSafeModelResult;
  running: boolean;
}) {
  const modelId = result?.model_id;
  const modelName = result?.model_name || (modelId ? MODEL_NAMES[modelId] : 'DeepSafe model');
  const status = running ? 'running' : result?.status || 'not_run';
  return (
    <article className="rounded-xl border border-slate-700/80 bg-slate-950/60 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">{modelName}</h3>
          <p className="mt-1 text-[11px] text-slate-500">
            Model manifest {result?.model_version || '1.0.0'}
          </p>
        </div>
        <span className={`rounded-full border px-2 py-1 text-[10px] font-bold uppercase ${statusStyle(status)}`}>
          {status.replace(/_/g, ' ')}
        </span>
      </div>
      {running ? (
        <div className="flex items-center gap-2 text-xs text-cyan-300">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Running real model inference…
        </div>
      ) : result?.status === 'completed' ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-slate-900 p-3">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Raw fake-class score</p>
              <p className="mt-1 font-mono text-lg font-bold text-white">
                {result.score === null ? '—' : `${(result.score * 100).toFixed(2)}%`}
              </p>
            </div>
            <div className="rounded-lg bg-slate-900 p-3">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Classification</p>
              <p className={`mt-1 text-lg font-bold ${result.classification === 'fake' ? 'text-rose-300' : 'text-emerald-300'}`}>
                {result.classification || 'Not reported'}
              </p>
            </div>
          </div>
          <p className="text-[11px] leading-5 text-slate-400">{result.score_meaning}</p>
          {result.inference_time_seconds !== null && (
            <p className="text-[10px] text-slate-500">
              Model runtime: {result.inference_time_seconds.toFixed(2)} s · threshold: {result.threshold}
            </p>
          )}
        </>
      ) : (
        <p className="text-xs leading-5 text-rose-200">
          {result?.error || 'No model output was returned. This is not a negative result.'}
        </p>
      )}
      {!running && result?.raw_output !== null && result?.raw_output !== undefined && (
        <details className="border-t border-slate-800 pt-2">
          <summary className="cursor-pointer text-[11px] font-semibold text-cyan-300">View raw model output</summary>
          <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-900 p-3 text-[10px] leading-4 text-slate-300">
            {JSON.stringify(result.raw_output, null, 2)}
          </pre>
        </details>
      )}
    </article>
  );
}

export const AIImageDeepfakeLab: React.FC<AIImageDeepfakeLabProps> = ({
  evidenceList,
  selectedItem,
  investigations,
  currentCase,
  onSelectEvidence,
  onAddEvidence,
}) => {
  const imageEvidence = evidenceList.filter((item) => item.mediaType === 'image');
  const selectedImage = selectedItem?.mediaType === 'image' ? selectedItem : undefined;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [targetInvestigationId, setTargetInvestigationId] = useState(currentCase?.id || investigations[0]?.id || '');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [health, setHealth] = useState<DeepSafeHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<DeepSafeImageAnalysis | null>(null);
  const [history, setHistory] = useState<DeepSafeImageAnalysis[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [analysisRunning, setAnalysisRunning] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (currentCase?.id && investigations.some((item) => item.id === currentCase.id)) {
      setTargetInvestigationId(currentCase.id);
    } else if (!investigations.some((item) => item.id === targetInvestigationId)) {
      setTargetInvestigationId(investigations[0]?.id || '');
    }
  }, [currentCase?.id, investigations, targetInvestigationId]);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      setHealth(await fetchDeepSafeHealth());
    } catch (error) {
      setHealth(null);
      setHealthError(error instanceof Error ? error.message : 'DeepSafe health could not be checked.');
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  const refreshHistory = useCallback(async () => {
    if (!selectedImage) {
      setHistory([]);
      setHistoryError(null);
      setAnalysis(null);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const savedRuns = await syncFetchDeepSafeImageDetectionHistory(
        selectedImage.investigationId,
        selectedImage.id,
      );
      setHistory(savedRuns);
      setAnalysis((current) =>
        current?.evidence_id === selectedImage.id ? current : savedRuns[0] || null,
      );
    } catch (error) {
      setHistory([]);
      setHistoryError(error instanceof Error ? error.message : 'DeepSafe history could not be loaded.');
    } finally {
      setHistoryLoading(false);
    }
  }, [selectedImage?.id, selectedImage?.investigationId]);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const handleUpload = async (file?: File) => {
    if (!file) return;
    setUploadError(null);
    if (!targetInvestigationId) {
      setUploadError('Select or create an investigation before adding image evidence.');
      return;
    }
    if (file.size <= 0 || file.size > 25 * 1024 * 1024) {
      setUploadError('Choose a non-empty image no larger than 25 MB.');
      return;
    }
    const extension = file.name.split('.').pop()?.toLowerCase();
    const expectedMime = extension === 'png'
      ? 'image/png'
      : extension === 'jpg' || extension === 'jpeg'
        ? 'image/jpeg'
        : null;
    if (!expectedMime || (file.type && file.type !== expectedMime)) {
      setUploadError('DeepSafe supports JPEG/JPG and PNG images only.');
      return;
    }

    const normalizedFile = file.type === expectedMime
      ? file
      : new File([file], file.name, { type: expectedMime, lastModified: file.lastModified });
    const previewUrl = URL.createObjectURL(normalizedFile);
    setUploading(true);
    try {
      const dimensions = await readImageDimensions(normalizedFile);
      if (dimensions.width * dimensions.height > 30_000_000) {
        throw new Error('The image exceeds the 30-megapixel analysis limit.');
      }
      const [metadata, thumbnailUrl] = await Promise.all([
        extractMediaMetadata(normalizedFile),
        generateThumbnail(normalizedFile),
      ]);
      metadata.fileSizeBytes = normalizedFile.size;
      metadata.fileFormat = expectedMime;
      metadata.dimensions = dimensions;
      const hashesPromise = calculateEvidenceHashes(normalizedFile);
      const savedItem = await onAddEvidence(
        {
          investigationId: targetInvestigationId,
          userId: currentCase?.userId || '',
          fileName: normalizedFile.name,
          fileSize: normalizedFile.size,
          mimeType: expectedMime,
          mediaType: 'image',
          sha256Hash: '',
          storageUrl: previewUrl,
          previewUrl,
          thumbnailUrl: thumbnailUrl || undefined,
          isOriginal: false,
          verified: false,
          metadata,
        },
        normalizedFile,
        hashesPromise,
      );
      onSelectEvidence(savedItem);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'The image evidence could not be uploaded.');
    } finally {
      URL.revokeObjectURL(previewUrl);
      setUploading(false);
    }
  };

  const runAnalysis = async () => {
    if (!selectedImage) return;
    setAnalysisRunning(true);
    setSaveError(null);
    const savedDimensions = selectedImage.metadata.dimensions;
    let dimensions = savedDimensions && savedDimensions.width && savedDimensions.height
      ? savedDimensions
      : null;
    try {
      if (!dimensions) dimensions = await readImageDimensions(selectedImage.previewUrl);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Image dimensions could not be read.');
    }
    if (!dimensions || !selectedImage.sha256Hash) {
      setAnalysisRunning(false);
      setSaveError('This evidence is missing a verified SHA-256 or image dimensions. Re-upload it through this lab.');
      return;
    }

    try {
      const result = await analyzeDeepSafeEvidence(selectedImage.investigationId, selectedImage.id);
      if (
        result.evidence_id !== selectedImage.id ||
        result.investigation_id !== selectedImage.investigationId ||
        result.image.sha256.toLowerCase() !== selectedImage.sha256Hash.toLowerCase()
      ) {
        throw new Error('The DeepSafe response did not match the selected evidence record.');
      }
      setAnalysis(result);
      try {
        await syncSaveDeepSafeImageDetection(result);
        await refreshHistory();
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : 'The analysis could not be saved to Supabase.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'DeepSafe image analysis failed.';
      const failedResult = createFailedDeepSafeAnalysis(
        {
          investigationId: selectedImage.investigationId,
          id: selectedImage.id,
          fileName: selectedImage.fileName,
          mimeType: selectedImage.mimeType,
          fileSize: selectedImage.fileSize,
          sha256Hash: selectedImage.sha256Hash,
          width: dimensions.width,
          height: dimensions.height,
        },
        message,
      );
      setAnalysis(failedResult);
      try {
        await syncSaveDeepSafeImageDetection(failedResult);
        await refreshHistory();
      } catch (saveError) {
        setSaveError(saveError instanceof Error ? saveError.message : 'The failed analysis could not be saved.');
      }
    } finally {
      setAnalysisRunning(false);
    }
  };

  const activeModelHealth = health?.models;
  const modelsStartingUp = Boolean(
    health?.available && Object.values(health.models).some((model) => !model.loaded),
  );

  return (
    <section className="space-y-5 rounded-2xl border border-cyan-900/50 bg-slate-950/60 p-4 shadow-xl shadow-black/20 sm:p-6">
      <header className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-4 sm:flex-row sm:items-start">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-300">
            <FileImage className="h-4 w-4" />
            AI Image Deepfake Detection Lab
          </div>
          <h2 className="mt-1 text-xl font-black text-white">DeepSafe image screening</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">
            Runs NPR Deepfake Detection and UniversalFakeDetect on the preserved evidence image.
            Model scores are uncalibrated outputs, not proof of authenticity or manipulation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshHealth()}
          disabled={healthLoading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-500 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
          Check models
        </button>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)]">
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-300">
            <UploadCloud className="h-4 w-4 text-cyan-300" />
            Evidence intake
          </div>
          <label className="block text-[11px] text-slate-400" htmlFor="deepsafe-investigation">
            Investigation
          </label>
          <select
            id="deepsafe-investigation"
            value={targetInvestigationId}
            onChange={(event) => setTargetInvestigationId(event.target.value)}
            disabled={uploading || investigations.length === 0}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
          >
            <option value="">Select an investigation</option>
            {investigations.map((investigation) => (
              <option key={investigation.id} value={investigation.id}>
                {investigation.caseNumber} — {investigation.title}
              </option>
            ))}
          </select>
          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            className="hidden"
            onChange={(event) => void handleUpload(event.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !targetInvestigationId}
            className="flex min-h-24 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-700/70 bg-slate-950/70 px-4 py-5 text-center text-xs text-slate-300 transition hover:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? <LoaderCircle className="h-5 w-5 animate-spin text-cyan-300" /> : <UploadCloud className="h-5 w-5 text-cyan-300" />}
            <span className="font-semibold">{uploading ? 'Preserving image evidence…' : 'Upload JPEG, JPG, or PNG evidence'}</span>
            <span className="text-[10px] text-slate-500">Maximum 25 MB · uploaded to the existing private evidence store</span>
          </button>
          {uploadError && <p role="alert" className="text-xs text-rose-300">{uploadError}</p>}
          {imageEvidence.length > 0 && (
            <>
              <label className="block text-[11px] text-slate-400" htmlFor="deepsafe-evidence">
                Or select an existing image evidence item
              </label>
              <select
                id="deepsafe-evidence"
                value={selectedImage?.id || ''}
                onChange={(event) => {
                  const item = imageEvidence.find((entry) => entry.id === event.target.value);
                  if (item) onSelectEvidence(item);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="">Select image evidence</option>
                {imageEvidence.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.fileName}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-slate-300">
            <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-cyan-300" /> Model services</span>
            {health?.available && <span className="text-[10px] font-semibold text-emerald-300">Both endpoints healthy</span>}
          </div>
          {healthError && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] leading-5 text-amber-200">
              {healthError}
            </div>
          )}
          {(['npr_deepfakedetection', 'universalfakedetect'] as DeepSafeModelId[]).map((modelId) => {
            const model = activeModelHealth?.[modelId];
            return (
              <div key={modelId} className="flex items-center justify-between gap-3 rounded-lg bg-slate-950/80 p-3">
                <div>
                  <p className="text-xs font-semibold text-white">{MODEL_NAMES[modelId]}</p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {model ? `v${model.model_version}${model.loaded ? ' · loaded' : ' · loading at startup'}` : 'Status not checked'}
                  </p>
                </div>
                <span className={`rounded-full border px-2 py-1 text-[9px] font-bold uppercase ${statusStyle(model?.status || 'unknown')}`}>
                  {model?.status?.replace(/_/g, ' ') || 'unknown'}
                </span>
              </div>
            );
          })}
          <p className="text-[10px] leading-4 text-slate-500">
            Models preload at service startup and stay resident. Health means an endpoint responds; it does not mean a prediction has been made.
          </p>
          {modelsStartingUp && (
            <p role="status" className="text-[11px] leading-5 text-amber-200">
              Models are warming up. Analysis becomes available after both report loaded.
            </p>
          )}
        </div>
      </div>

      {selectedImage ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,1.3fr)]">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-300">
              <FileImage className="h-4 w-4 text-cyan-300" /> Original evidence
            </div>
            <div className="flex min-h-44 items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-black">
              <img src={selectedImage.previewUrl} alt={`Original evidence ${selectedImage.fileName}`} className="max-h-80 max-w-full object-contain" />
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[10px]">
              <dt className="text-slate-500">Filename</dt><dd className="break-all text-slate-200">{selectedImage.fileName}</dd>
              <dt className="text-slate-500">Format</dt><dd className="text-slate-200">{selectedImage.mimeType}</dd>
              <dt className="text-slate-500">Size</dt><dd className="text-slate-200">{formatBytes(selectedImage.fileSize)}</dd>
              <dt className="text-slate-500">Dimensions</dt>
              <dd className="text-slate-200">
                {selectedImage.metadata.dimensions
                  ? `${selectedImage.metadata.dimensions.width} × ${selectedImage.metadata.dimensions.height}`
                  : 'Read from original when analysis starts'}
              </dd>
              <dt className="text-slate-500">SHA-256</dt>
              <dd className="break-all font-mono text-cyan-200">{selectedImage.sha256Hash || 'Not available'}</dd>
            </dl>
            <button
              type="button"
              onClick={() => void runAnalysis()}
              disabled={analysisRunning || uploading || historyLoading || modelsStartingUp}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-black text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {analysisRunning ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
              {analysisRunning
                ? 'Analyzing preserved evidence…'
                : modelsStartingUp
                  ? 'Models warming up…'
                  : 'Start DeepSafe Analysis'}
            </button>
            {saveError && <p role="alert" className="text-[11px] leading-5 text-rose-300">{saveError}</p>}
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-300">
                  <ActivityIcon />
                  Individual model results
                </div>
                {analysis && (
                  <button
                    type="button"
                    onClick={() => downloadDeepSafeImageReport(analysis)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-[10px] font-semibold text-cyan-200 hover:border-cyan-500"
                  >
                    <Download className="h-3.5 w-3.5" /> Download PDF report
                  </button>
                )}
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <ModelResultCard result={analysis?.models.npr_deepfakedetection} running={analysisRunning} />
                <ModelResultCard result={analysis?.models.universalfakedetect} running={analysisRunning} />
              </div>
            </div>

            {analysis && (
              <div className={`rounded-xl border p-4 ${
                analysis.ensemble.assessment === 'possible_ai_generated' || analysis.ensemble.assessment === 'analysis_failed'
                  ? 'border-rose-500/40 bg-rose-950/20'
                  : analysis.ensemble.assessment === 'non_flagged_consistent'
                    ? 'border-emerald-500/40 bg-emerald-950/20'
                    : 'border-amber-500/40 bg-amber-950/20'
              }`}>
                <div className="flex items-start gap-3">
                  {analysis.ensemble.assessment === 'non_flagged_consistent'
                    ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
                    : analysis.ensemble.assessment === 'inconclusive'
                      ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                      : <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Ensemble assessment</p>
                    <h3 className="mt-1 text-lg font-black text-white">{assessmentLabels[analysis.ensemble.assessment]}</h3>
                    <p className="mt-2 text-xs leading-5 text-slate-200">
                      {analysis.ensemble.fake_votes} fake-class vote(s) from {analysis.ensemble.total_votes} usable model output(s).
                      {' '}This vote count is not a confidence score.
                    </p>
                    <p className="mt-2 text-[11px] leading-5 text-slate-400">{analysis.ensemble.method}</p>
                    <ul className="mt-3 space-y-2 text-xs leading-5 text-slate-200">
                      {analysis.ensemble.observations.map((observation, index) => (
                        <li key={`${index}-${observation}`} className="flex gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />
                          {observation}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 text-[10px] text-slate-500">
                      Processed {new Date(analysis.analyzed_at).toLocaleString()} · {analysis.processing_status} · {analysis.duration_ms} ms
                    </p>
                  </div>
                </div>
              </div>
            )}

            {analysis?.error_detail && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-200">
                {analysis.error_detail}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/30 p-8 text-center">
          <FileImage className="mx-auto h-8 w-8 text-slate-500" />
          <p className="mt-3 text-sm font-semibold text-slate-300">Upload or select an image evidence item to begin.</p>
          <p className="mt-1 text-xs text-slate-500">Video and audio evidence are not analyzed by this image module.</p>
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-300">
            <Clock3 className="h-4 w-4 text-cyan-300" /> Analysis history
          </h3>
          {historyLoading && <LoaderCircle className="h-4 w-4 animate-spin text-cyan-300" />}
        </div>
        {historyError && <p role="alert" className="text-xs text-amber-200">{historyError}</p>}
        {!historyError && history.length === 0 && (
          <p className="text-xs text-slate-500">
            {selectedImage ? 'No saved DeepSafe analyses for this evidence item.' : 'Select evidence to view its saved analysis history.'}
          </p>
        )}
        {history.length > 0 && (
          <div className="space-y-2">
            {history.map((item, index) => (
              <button
                type="button"
                key={`${item.analyzed_at}-${index}`}
                onClick={() => setAnalysis(item)}
                className={`grid w-full grid-cols-1 gap-2 rounded-lg border p-3 text-left transition sm:grid-cols-[1fr_auto_auto] sm:items-center ${
                  analysis?.analyzed_at === item.analyzed_at ? 'border-cyan-500/50 bg-cyan-500/5' : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                }`}
              >
                <span className="text-xs font-semibold text-slate-200">{assessmentLabels[item.ensemble.assessment]}</span>
                <span className="text-[10px] text-slate-400">{item.processing_status}</span>
                <span className="text-[10px] text-slate-500">{new Date(item.analyzed_at).toLocaleString()}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <details className="rounded-xl border border-slate-800 bg-slate-900/30 p-4">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-300">
          <FileText className="h-4 w-4 text-cyan-300" /> Technical details and limitations
        </summary>
        <ul className="mt-3 space-y-2 text-[11px] leading-5 text-slate-400">
          <li>DeepSafe source revision: 2285e8aaa30b2df0508d570172643d1cae40703f. Model manifest versions are reported separately for each detector.</li>
          <li>Both models return sigmoid outputs and use a 0.5 classification threshold. Their scores are not calibrated probabilities.</li>
          <li>Fusion uses DeepSafe hard voting on classifications. Raw scores are never averaged; a disagreement or incomplete run is inconclusive.</li>
          <li>JPEG/JPG and PNG only. Images are limited to 25 MB and 30 megapixels. The original remains in VexaLens private evidence storage.</li>
          <li>This screening does not localize manipulated regions and cannot establish that an image is genuine or fake.</li>
          <li>Failed model calls are recorded separately and are never converted into a non-flagged prediction.</li>
        </ul>
      </details>
    </section>
  );
};

function ActivityIcon() {
  return <ShieldCheck className="h-4 w-4 text-cyan-300" />;
}
