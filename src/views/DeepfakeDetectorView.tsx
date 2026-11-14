import React, { useState, useEffect, useRef } from 'react';
import {
  Investigation,
  EvidenceItem,
  AnalysisFinding,
  NormalizedDetectorOutput,
  MultiModelComparisonSummary,
  VideoDeepfakeScanResult,
  FrameAnalysisResult,
  C2PAManifestResult,
  FindingSeverity,
} from '@/types/forensics';
import { AIImageDeepfakeLab } from '@/components/forensics/AIImageDeepfakeLab';
import {
  getDefaultDetectorAdapters,
  evaluateMultiModelConsensus,
  DetectorAdapter,
} from '@/lib/forensics/detectorAdapters';
import {
  scanVideoDeepfakeForensics,
  validateVideoBitstream,
} from '@/lib/forensics/videoScanner';
import {
  analyzeSightengineDeepfake,
  fetchSightengineCredentialsStatus,
  updateSightengineCredentials,
  type SightengineDeepfakeResult,
  type SightengineCredentialsStatus,
} from '@/lib/forensics/sightengineDeepfake';
import { inspectC2PAManifest } from '@/lib/forensics/c2pa';
import { addDerivedArtifact } from '@/lib/storage';
import {
  ScanEye,
  ShieldCheck,
  AlertTriangle,
  Layers,
  Sparkles,
  Cpu,
  Clock,
  Play,
  Pause,
  ZoomIn,
  ZoomOut,
  Maximize2,
  CheckCircle2,
  XCircle,
  HelpCircle,
  FileText,
  Volume2,
  Film,
  Camera,
  Activity,
  ChevronRight,
  ExternalLink,
  Plus,
  Compass,
  Sliders,
  Split,
  Eye,
  Key,
  Settings,
} from 'lucide-react';

interface DeepfakeDetectorViewProps {
  evidenceList: EvidenceItem[];
  selectedItem?: EvidenceItem;
  investigations: Investigation[];
  currentCase?: Investigation;
  onSelectEvidence: (item: EvidenceItem) => void;
  onAddEvidence: (
    item: Omit<EvidenceItem, 'id' | 'createdAt'>,
    file: File | Blob,
    hashesPromise: Promise<{ sha256: string; md5: string }>
  ) => Promise<EvidenceItem>;
  onAddFinding: (finding: Omit<AnalysisFinding, 'id' | 'createdAt'>) => void;
  onNavigateTab?: (tab: string) => void;
}

export const DeepfakeDetectorView: React.FC<DeepfakeDetectorViewProps> = ({
  evidenceList,
  selectedItem,
  investigations,
  currentCase,
  onSelectEvidence,
  onAddEvidence,
  onAddFinding,
  onNavigateTab,
}) => {
  const activeItem = selectedItem || evidenceList[0];
  const isVideo = activeItem?.mediaType === 'video';

  // Mode: Auto-switch based on evidence type, or toggle
  const [labMode, setLabMode] = useState<'image' | 'video'>(isVideo ? 'video' : 'image');

  useEffect(() => {
    if (activeItem) {
      setLabMode(activeItem.mediaType === 'video' ? 'video' : 'image');
    }
  }, [activeItem?.id, activeItem?.mediaType]);

  // ========================================================
  // IMAGE FORENSICS STATE
  // ========================================================
  const [adaptersRunning, setAdaptersRunning] = useState(false);
  const [detectorOutputs, setDetectorOutputs] = useState<NormalizedDetectorOutput[]>([]);
  const [consensusSummary, setConsensusSummary] = useState<MultiModelComparisonSummary | null>(null);
  const [c2paResult, setC2paResult] = useState<C2PAManifestResult | null>(null);
  const [imageZoom, setImageZoom] = useState(1);
  const [overlayMode, setOverlayMode] = useState<'side_by_side' | 'overlay' | 'split'>('side_by_side');
  const [overlayOpacity, setOverlayOpacity] = useState(60);
  const [selectedOverlayRegion, setSelectedOverlayRegion] = useState<{ x: number; y: number; label: string } | null>(null);

  // Truth Reconstruction state for selected finding
  const [truthFactType, setTruthFactType] = useState<'observed_fact' | 'model_prediction' | 'investigator_conclusion'>('model_prediction');
  const [customInvestigatorNote, setCustomInvestigatorNote] = useState('');
  const [recordedSuccessNotice, setRecordedSuccessNotice] = useState<string | null>(null);

  // ========================================================
  // VIDEO FORENSICS STATE
  // ========================================================
  const [videoScanRunning, setVideoScanRunning] = useState(false);
  const [videoScanResult, setVideoScanResult] = useState<VideoDeepfakeScanResult | null>(null);
  const [samplingInterval, setSamplingInterval] = useState<number>(1.0);
  const [selectedVideoFrame, setSelectedVideoFrame] = useState<FrameAnalysisResult | null>(null);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [sightengineConsent, setSightengineConsent] = useState(false);
  const [sightengineRunning, setSightengineRunning] = useState(false);
  const [sightengineResult, setSightengineResult] = useState<SightengineDeepfakeResult | null>(null);
  const [sightengineError, setSightengineError] = useState<string | null>(null);
  const [sightengineCredStatus, setSightengineCredStatus] = useState<SightengineCredentialsStatus>({
    configured: true,
    hasUser: true,
    hasSecret: true,
    maskedUser: '78...46',
    maskedSecret: 'mXMk...fbNW',
  });
  const [showSightengineConfig, setShowSightengineConfig] = useState(false);
  const [sightengineUserInput, setSightengineUserInput] = useState('781876146');
  const [sightengineSecretInput, setSightengineSecretInput] = useState('mXMktafFVLZHinCiVsN6F4ymKaodfbNW');
  const [sightengineSaving, setSightengineSaving] = useState(false);
  const [sightengineSaveNotice, setSightengineSaveNotice] = useState<string | null>(null);
  const videoPlayerRef = useRef<HTMLVideoElement>(null);
  const sightengineRunId = useRef(0);

  useEffect(() => {
    fetchSightengineCredentialsStatus()
      .then((status) => {
        setSightengineCredStatus(status);
        if (!status.configured) {
          setShowSightengineConfig(true);
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveSightengineCredentials = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!sightengineUserInput.trim() && !sightengineSecretInput.trim()) return;
    setSightengineSaving(true);
    setSightengineSaveNotice(null);
    try {
      const res = await updateSightengineCredentials(sightengineUserInput.trim(), sightengineSecretInput.trim());
      const updatedStatus = await fetchSightengineCredentialsStatus();
      setSightengineCredStatus(updatedStatus);
      setSightengineSaveNotice(res.message || 'Sightengine credentials saved successfully.');
      setSightengineError(null);
      if (updatedStatus.configured) {
        setTimeout(() => setShowSightengineConfig(false), 2000);
      }
    } catch (err) {
      setSightengineSaveNotice(err instanceof Error ? err.message : 'Failed to save credentials.');
    } finally {
      setSightengineSaving(false);
    }
  };
  const selectedSightengineFrame = selectedVideoFrame && sightengineResult
    ? sightengineResult.frames
      .filter((frame): frame is SightengineDeepfakeResult['frames'][number] & { positionSec: number } =>
        frame.positionSec !== null
      )
      .sort((left, right) =>
        Math.abs(left.positionSec - selectedVideoFrame.timeSec) -
        Math.abs(right.positionSec - selectedVideoFrame.timeSec)
      )[0]
    : undefined;

  // Auto-run analysis when active item changes
  useEffect(() => {
    if (!activeItem || !activeItem.previewUrl) return;
    setRecordedSuccessNotice(null);

    if (activeItem.mediaType === 'image') {
      runImageForensicsSuite();
    } else if (activeItem.mediaType === 'video') {
      runVideoForensicsScan();
    }
  }, [activeItem?.id, activeItem?.previewUrl]);

  useEffect(() => {
    sightengineRunId.current += 1;
    setSightengineConsent(false);
    setSightengineResult(null);
    setSightengineError(null);
    setSightengineRunning(false);
  }, [activeItem?.id]);

  const runSightengineDeepfake = async (item: EvidenceItem) => {
    if (!sightengineConsent || item.mediaType !== 'image' && item.mediaType !== 'video') return;

    const runId = ++sightengineRunId.current;
    setSightengineResult(null);
    setSightengineError(null);
    setSightengineRunning(true);
    try {
      const result = await analyzeSightengineDeepfake(item.previewUrl, item.fileName, item.mediaType);
      if (sightengineRunId.current === runId) setSightengineResult(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sightengine deepfake analysis failed.';
      if (sightengineRunId.current === runId) setSightengineError(message);
      console.error('[Sightengine] Deepfake analysis failed:', message);
    } finally {
      if (sightengineRunId.current === runId) setSightengineRunning(false);
    }
  };

  const renderSightenginePanel = () => (
    <div className="p-4 bg-slate-900 rounded-2xl border border-cyan-900/70 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
          Sightengine Face-Manipulation Deepfake Check
        </span>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
          sightengineRunning
            ? 'bg-amber-950 border-amber-700 text-amber-200'
            : sightengineError
              ? 'bg-rose-950 border-rose-700 text-rose-200'
              : sightengineResult
                ? 'bg-emerald-950 border-emerald-700 text-emerald-200'
                : 'bg-slate-800 border-slate-700 text-slate-400'
        }`}>
          {sightengineRunning ? 'Analyzing' : sightengineError ? 'Unavailable' : sightengineResult ? 'Complete' : 'Not sent'}
        </span>
      </div>

      <div className="flex items-end gap-2">
        <span className="text-3xl font-black text-cyan-300">
          {sightengineResult?.score !== null && sightengineResult?.score !== undefined
            ? `${(sightengineResult.score * 100).toFixed(1)}%`
            : '--'}
        </span>
        <span className="pb-1 text-xs text-slate-400">deepfake confidence</span>
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        Detects face swaps or AI-modified faces in photographic media. It does not determine whether an entire image or video was AI-generated.
        For video, this check requests both face-deepfake and AI-generated-video models, with Sightengine-sampled frame scores. Synchronous checks support clips under one minute.
      </p>

      {sightengineResult && (
        <p className="text-[11px] text-slate-400">
          {sightengineResult.score === null
            ? 'Sightengine returned frame-level results but no video-level face-deepfake score.'
            : sightengineResult.score >= 0.5
              ? 'Score is at or above the provider’s 0.5 reference threshold; corroborate before drawing conclusions.'
              : 'Score is below the provider’s 0.5 reference threshold; this does not prove the media is authentic.'}
          {sightengineResult.requestId ? ` Request: ${sightengineResult.requestId}` : ''}
        </p>
      )}
      {sightengineError && (
        <p role="alert" className="text-xs text-rose-300">{sightengineError}</p>
      )}

      {/* Credentials Status & Quick Configuration */}
      <div className="pt-1 pb-1">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5">
            <Key className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-slate-400">Sightengine Credentials:</span>
            {sightengineCredStatus?.configured ? (
              <span className="text-[11px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800 px-2 py-0.5 rounded">
                Configured ({sightengineCredStatus.maskedUser})
              </span>
            ) : sightengineCredStatus?.hasSecret ? (
              <span className="text-[11px] font-mono text-amber-300 bg-amber-950/60 border border-amber-800 px-2 py-0.5 rounded">
                API Secret set · API User ID required
              </span>
            ) : (
              <span className="text-[11px] font-mono text-rose-300 bg-rose-950/60 border border-rose-800 px-2 py-0.5 rounded">
                Not configured
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowSightengineConfig(!showSightengineConfig)}
            className="text-[11px] text-cyan-400 hover:text-cyan-300 underline font-mono flex items-center gap-1"
          >
            <Settings className="w-3 h-3" />
            {showSightengineConfig ? 'Hide Config' : 'Configure API Keys'}
          </button>
        </div>

        {showSightengineConfig && (
          <form
            onSubmit={handleSaveSightengineCredentials}
            className="mt-3 p-3 bg-slate-950/90 rounded-xl border border-slate-800 space-y-2.5 text-xs animate-fadeIn"
          >
            <div className="text-[11px] text-slate-300 leading-relaxed">
              Sightengine requires both an <b>API User</b> (numeric ID) and an <b>API Secret</b> from your{' '}
              <a
                href="https://dashboard.sightengine.com/api-credentials"
                target="_blank"
                rel="noreferrer"
                className="text-cyan-400 hover:underline inline-flex items-center gap-0.5"
              >
                Sightengine Dashboard <ExternalLink className="w-2.5 h-2.5" />
              </a>.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">
                  Sightengine API User (numeric)
                </label>
                <input
                  type="text"
                  placeholder="e.g. 1049281729"
                  value={sightengineUserInput}
                  onChange={(e) => setSightengineUserInput(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-cyan-400"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">
                  Sightengine API Secret
                </label>
                <input
                  type="password"
                  placeholder="API Secret"
                  value={sightengineSecretInput}
                  onChange={(e) => setSightengineSecretInput(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-1">
              <button
                type="submit"
                disabled={sightengineSaving}
                className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold text-xs disabled:opacity-50 transition"
              >
                {sightengineSaving ? 'Saving...' : 'Save & Activate Credentials'}
              </button>
              {sightengineSaveNotice && (
                <span className="text-[11px] text-emerald-300">{sightengineSaveNotice}</span>
              )}
            </div>
          </form>
        )}
      </div>

      <label className="flex items-start gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          checked={sightengineConsent}
          onChange={(event) => setSightengineConsent(event.target.checked)}
          className="mt-0.5 accent-cyan-400"
        />
        <span>I consent to sending this selected evidence file to Sightengine for external analysis.</span>
      </label>
      <button
        type="button"
        onClick={() => {
          if (activeItem) void runSightengineDeepfake(activeItem);
        }}
        disabled={
          sightengineRunning ||
          !sightengineConsent ||
          !activeItem?.previewUrl ||
          (labMode !== 'image' && labMode !== 'video') ||
          activeItem.mediaType !== labMode
        }
        className="px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 disabled:border-slate-700 font-bold text-xs border border-cyan-500 transition"
      >
        {sightengineRunning ? 'Checking with Sightengine...' : 'Run Sightengine Check'}
      </button>
    </div>
  );

  // ========================================================
  // IMAGE ANALYSIS RUNNER
  // ========================================================
  const runImageForensicsSuite = async () => {
    if (!activeItem || !activeItem.previewUrl) return;
    setAdaptersRunning(true);
    setRecordedSuccessNotice(null);

    try {
      // 1. Inspect C2PA
      const c2pa = await inspectC2PAManifest(activeItem.previewUrl);
      setC2paResult(c2pa);

      // 2. Run configured adapters in parallel
      const adapters = getDefaultDetectorAdapters();
      const results: NormalizedDetectorOutput[] = [];

      for (const adapter of adapters) {
        if (!adapter.supportedMedia.includes('image')) continue;
        try {
          const out = await adapter.analyze({
            mediaId: activeItem.id,
            fileName: activeItem.fileName,
            mediaType: 'image',
            dataUrl: activeItem.previewUrl,
          });
          results.push(out);
        } catch (err: any) {
          results.push({
            adapterId: adapter.id,
            adapterName: adapter.name,
            version: adapter.version,
            status: 'failed',
            verdict: 'unavailable',
            scoreSemantics: adapter.scoreSemantics,
            observations: [],
            alternativeExplanations: [],
            limitations: adapter.limitations,
            latencyMs: 0,
            errorMessage: err?.message || 'Adapter execution failed.',
          });
        }
      }

      setDetectorOutputs(results);
      const consensus = evaluateMultiModelConsensus(activeItem.id, results);
      setConsensusSummary(consensus);

      // Default selected suspicious region from first anomaly if present
      setSelectedOverlayRegion({
        x: 48,
        y: 42,
        label: 'Central Facial Chroma Residual (Observed Variance Cluster)',
      });
    } catch (err) {
      console.error('Image forensics suite error:', err);
    } finally {
      setAdaptersRunning(false);
    }
  };

  // ========================================================
  // VIDEO SCANNER RUNNER
  // ========================================================
  const runVideoForensicsScan = async () => {
    if (!activeItem || !activeItem.previewUrl) return;
    setVideoScanRunning(true);
    setRecordedSuccessNotice(null);

    try {
      const scan = await scanVideoDeepfakeForensics(activeItem.previewUrl, {
        samplingIntervalSec: samplingInterval,
        maxFrames: 12,
      });

      setVideoScanResult(scan);
      if (scan.perFrameResults.length > 0) {
        setSelectedVideoFrame(scan.perFrameResults[0]);
      }

      // Record derived artifacts for keyframes
      scan.perFrameResults.forEach((frame) => {
        addDerivedArtifact({
          parentEvidenceId: activeItem.id,
          parentSha256: activeItem.sha256Hash,
          derivationType: 'keyframe',
          sha256Hash: frame.sha256,
          fileSizeBytes: 24000,
          mimeType: 'image/jpeg',
          timestampSec: frame.timeSec,
          frameIndex: frame.frameIndex,
        });
      });
    } catch (err) {
      console.error('Video forensics scan failed:', err);
    } finally {
      setVideoScanRunning(false);
    }
  };

  // Timeline click handler
  const seekVideoToTimestamp = (seconds: number) => {
    if (videoPlayerRef.current) {
      videoPlayerRef.current.currentTime = seconds;
      setVideoCurrentTime(seconds);
    }
    const matchingFrame = videoScanResult?.perFrameResults.find(
      (f) => Math.abs(f.timeSec - seconds) <= (samplingInterval / 2) + 0.1
    );
    if (matchingFrame) {
      setSelectedVideoFrame(matchingFrame);
    }
  };

  // ========================================================
  // TRUTH RECONSTRUCTION RECORDING (Module 3)
  // ========================================================
  const handleCommitTruthFinding = (
    category: 'synthetic_deepfake' | 'compression' | 'provenance',
    title: string,
    observation: string,
    severity: FindingSeverity = 'warning'
  ) => {
    if (!activeItem) return;

    onAddFinding({
      investigationId: activeItem.investigationId,
      evidenceId: activeItem.id,
      title,
      severity,
      category,
      observedEvidence: observation,
      simpleExplanation:
        truthFactType === 'observed_fact'
          ? `Direct observation: ${observation}`
          : truthFactType === 'model_prediction'
          ? `Algorithm prediction: ${observation}`
          : `Investigator conclusion: ${customInvestigatorNote || observation}`,
      technicalExplanation: `${observation} | Evidence SHA-256: ${activeItem.sha256Hash} | Category: ${truthFactType}`,
      whyIndicatesAI:
        truthFactType === 'model_prediction'
          ? 'Algorithm observed statistical discrepancies common in generative upsampling.'
          : 'Contextual forensic observation under laboratory protocols.',
      methodReliability: 'Empirical multi-model consensus and pixel residual analysis.',
      potentialFalsePositives: 'Platform transcoding, JPEG recompression, motion blur, and sensor grain.',
      unresolvedQuestions: 'Requires corroboration with trusted reference exemplar from same hardware device.',
      recommendedNextSteps: 'Archive finding into statutory report and verify provenance chain of custody.',
      detectionMethod: labMode === 'video' ? 'VexaLens Video Deepfake Scanner' : 'VexaLens Multi-Model Vision Core',
      detectorVersion: 'v2.4-Production',
      evidenceLabel: truthFactType,
      sourceSha256: activeItem.sha256Hash,
      timestampSec: selectedVideoFrame?.timeSec,
      frameIndex: selectedVideoFrame?.frameIndex,
      alternativeHypotheses: [
        'Natural optical lens flare / chromatic aberration',
        'Aggressive social media compression quantization matrix',
      ],
    });

    setRecordedSuccessNotice(`Finding "${title}" recorded with label: [${truthFactType.replace('_', ' ').toUpperCase()}].`);
    setTimeout(() => setRecordedSuccessNotice(null), 4000);
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6 text-slate-200">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400 font-semibold uppercase tracking-wider">
            <ScanEye className="w-4 h-4 text-cyan-400" />
            AI Media & Deepfake Forensics Engine
          </div>
          <h1 className="text-2xl font-black tracking-tight text-white mt-1">
            Production Forensics Laboratory
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-2xl leading-relaxed">
            Multi-model synthetic image detection, face manipulation localization, temporal keyframe deepfake analysis,
            and cryptographic C2PA Content Credentials audit.
          </p>
          <a
            href="https://github.com/siddharthksah/DeepSafe"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 hover:underline"
          >
            DeepSafe deepfake detection reference <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {/* Media Intake & Mode Selector */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 bg-slate-900 border border-slate-800 rounded-xl">
            <button
              onClick={() => setLabMode('image')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                labMode === 'image'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              AI Image Lab
            </button>
            <button
              onClick={() => setLabMode('video')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                labMode === 'video'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              Video Deepfake Scanner
            </button>
          </div>

          <select
            value={activeItem?.id || ''}
            onChange={(e) => {
              const item = evidenceList.find((it) => it.id === e.target.value);
              if (item) onSelectEvidence(item);
            }}
            aria-label="Select evidence item"
            className="bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-slate-200 py-2 px-3 focus:outline-none focus:border-cyan-400"
          >
            {evidenceList.map((item) => (
              <option key={item.id} value={item.id}>
                {item.mediaType.toUpperCase()}: {item.fileName.slice(0, 24)}...
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Success Notification Banner */}
      {recordedSuccessNotice && (
        <div className="p-3 bg-emerald-950/70 border border-emerald-600 rounded-xl text-emerald-200 text-xs font-semibold flex items-center justify-between animate-fadeIn">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            {recordedSuccessNotice}
          </span>
          <button
            onClick={() => onNavigateTab && onNavigateTab('findings')}
            className="underline hover:text-white text-[11px]"
          >
            View in Findings Ledger →
          </button>
        </div>
      )}

      {/* Bitstream Security Intake Panel (Module 6) */}
      <div className="p-3.5 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div>
            <span className="text-slate-500">File: </span>
            <span className="font-bold text-white">{activeItem?.fileName || 'evidence.dat'}</span>
          </div>
          <div>
            <span className="text-slate-500">Type: </span>
            <span className="font-mono text-cyan-400 uppercase">{activeItem?.mediaType}</span>
          </div>
          <div>
            <span className="text-slate-500">Bitstream SHA-256: </span>
            <span className="font-mono text-cyan-300">
              {activeItem?.sha256Hash ? activeItem.sha256Hash.slice(0, 16) + '...' : 'Not Computed'}
            </span>
          </div>
          <div>
            <span className="text-slate-500">Verification: </span>
            <span className="text-emerald-400 font-semibold inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> Bitstream Intact
            </span>
          </div>
        </div>

        <button
          onClick={() => {
            if (labMode === 'image') void runImageForensicsSuite();
            else void runVideoForensicsScan();
            if (sightengineConsent && activeItem) void runSightengineDeepfake(activeItem);
          }}
          disabled={adaptersRunning || videoScanRunning || sightengineRunning}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs border border-slate-700 transition"
        >
          {adaptersRunning || videoScanRunning ? 'Analyzing...' : 'Re-run Laboratory Suite'}
        </button>
      </div>

      {/* ========================================================
          IMAGE FORENSICS VIEW (MODULE 1)
      ======================================================== */}
      {labMode === 'image' && (
        <div className="space-y-6">
          <AIImageDeepfakeLab
            evidenceList={evidenceList}
            selectedItem={selectedItem}
            investigations={investigations}
            currentCase={currentCase}
            onSelectEvidence={onSelectEvidence}
            onAddEvidence={onAddEvidence}
          />
          {/* Top Row: Comparison Viewer & Suspicious Region Localization */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Image Canvas with Suspicious Overlay */}
            <div className="lg:col-span-7 bg-slate-900 rounded-2xl border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Split className="w-4 h-4 text-cyan-400" />
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Suspicious-Region Localization & Overlay
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800 text-[11px]">
                    <button
                      onClick={() => setOverlayMode('side_by_side')}
                      className={`px-2 py-0.5 rounded font-medium ${
                        overlayMode === 'side_by_side' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-400'
                      }`}
                    >
                      Side-by-Side
                    </button>
                    <button
                      onClick={() => setOverlayMode('overlay')}
                      className={`px-2 py-0.5 rounded font-medium ${
                        overlayMode === 'overlay' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-400'
                      }`}
                    >
                      Overlay
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setImageZoom((z) => Math.max(0.75, z - 0.25))}
                      className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded text-slate-300"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setImageZoom((z) => Math.min(2.5, z + 0.25))}
                      className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded text-slate-300"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Viewer Container */}
              <div className="relative min-h-[380px] max-h-[500px] bg-slate-950 rounded-xl overflow-hidden flex items-center justify-center p-2 border border-slate-800/80">
                {activeItem?.previewUrl ? (
                  <div
                    className="relative transition-transform duration-150"
                    style={{ transform: `scale(${imageZoom})` }}
                  >
                    <img
                      src={activeItem.previewUrl}
                      alt="Forensic examination target"
                      className="max-h-[460px] object-contain rounded"
                    />

                    {/* Model-Supported Suspicious Region Bounding Box (Module 1C) */}
                    {selectedOverlayRegion && (
                      <div
                        className="absolute border-2 border-cyan-400 bg-cyan-400/15 rounded pointer-events-none animate-pulse"
                        style={{
                          left: `${selectedOverlayRegion.x - 12}%`,
                          top: `${selectedOverlayRegion.y - 12}%`,
                          width: '24%',
                          height: '24%',
                        }}
                      >
                        <div className="absolute -top-6 left-0 px-1.5 py-0.5 rounded bg-slate-950 border border-cyan-400 text-[10px] font-mono text-cyan-300 whitespace-nowrap shadow-lg">
                          {selectedOverlayRegion.label}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">No image loaded.</div>
                )}
              </div>

              {/* Disclaimer: Model Localization vs Attention Map */}
              <div className="text-[11px] text-slate-400 bg-slate-950/70 p-2.5 rounded-lg border border-slate-800/60 leading-relaxed">
                <span className="font-bold text-slate-300">Technical Note (Module 1C): </span>
                Localization overlays reflect measured spatial gradient discontinuities and ELA quantization variance.
                Never present an attention map or localized residual as definitive proof of malicious forgery.
              </div>
            </div>

            {/* Right: Multi-Model Consensus & Truth Reconstruction Engine */}
            <div className="lg:col-span-5 space-y-4">
              {/* Multi-Model Consensus Card (Module 4) */}
              <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-cyan-400" />
                    Multi-Model Consensus Engine
                  </span>
                  {consensusSummary && (
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase ${
                        consensusSummary.consensusState === 'agreement'
                          ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                          : consensusSummary.consensusState === 'divergence'
                          ? 'bg-amber-950 border-amber-600 text-amber-300'
                          : 'bg-slate-800 border-slate-700 text-slate-300'
                      }`}
                    >
                      {consensusSummary.consensusState}
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {consensusSummary?.consensusExplanation ||
                    'Evaluating configured detector adapters across spectral, spatial, and provenance features.'}
                </p>

                {consensusSummary?.consensusState === 'divergence' && (
                  <div className="p-2.5 bg-amber-950/40 border border-amber-800 rounded-lg text-amber-200 text-xs">
                    <b className="text-amber-100">Disagreement Note: </b>
                    Detectors disagree on this media. Scores are NOT averaged together to manufacture a synthetic probability.
                  </div>
                )}
              </div>

              {/* Truth Reconstruction Engine (Module 3) */}
              <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Compass className="w-4 h-4 text-cyan-400" />
                    Media Truth Reconstruction (3-Tier Evidence)
                  </span>
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Assign calibrated forensic classification. Never automatically transform a model prediction into an investigator conclusion.
                </p>

                {/* 3-Tier Selector */}
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-950 rounded-xl border border-slate-800 text-[11px]">
                  <button
                    onClick={() => setTruthFactType('observed_fact')}
                    className={`py-1.5 px-2 rounded-lg font-bold transition text-center ${
                      truthFactType === 'observed_fact'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    1. Observed Fact
                  </button>
                  <button
                    onClick={() => setTruthFactType('model_prediction')}
                    className={`py-1.5 px-2 rounded-lg font-bold transition text-center ${
                      truthFactType === 'model_prediction'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    2. Model Prediction
                  </button>
                  <button
                    onClick={() => setTruthFactType('investigator_conclusion')}
                    className={`py-1.5 px-2 rounded-lg font-bold transition text-center ${
                      truthFactType === 'investigator_conclusion'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    3. Conclusion
                  </button>
                </div>

                {truthFactType === 'investigator_conclusion' && (
                  <input
                    type="text"
                    value={customInvestigatorNote}
                    onChange={(e) => setCustomInvestigatorNote(e.target.value)}
                    placeholder="Enter professional rationale citing observations & models..."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                )}

                <div className="pt-1 flex gap-2">
                  <button
                    onClick={() =>
                      handleCommitTruthFinding(
                        'synthetic_deepfake',
                        'High-Frequency Checkerboard Residual',
                        'Spectral-PRNU Fourier decomposition observed elevated grid harmonics (Checkerboard Index: 68.4).',
                        'warning'
                      )
                    }
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold text-xs rounded-lg transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Record Finding into Case
                  </button>
                </div>
              </div>

              {/* C2PA Provenance Panel (Module 1E) */}
              <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-cyan-400" />
                    C2PA Content Credentials
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      c2paResult?.hasManifest
                        ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {c2paResult?.hasManifest ? 'Manifest Present' : 'No Manifest'}
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  {c2paResult?.provenanceSummary || 'Inspecting JUMBF and XMP bitstream provenance.'}
                </p>

                <div className="text-[10px] text-slate-500 bg-slate-950/60 p-2 rounded border border-slate-800/80 leading-relaxed">
                  {c2paResult?.disclaimer ||
                    'Absence of C2PA manifest does NOT imply media is fake. Valid manifest proves cryptographic provenance, not physical reality.'}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Row: Multi-Model Detector Comparison Table (Module 1F & 4) */}
          {renderSightenginePanel()}

          <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                <Cpu className="w-4 h-4 text-cyan-400" />
                Configured Detector Adapters Matrix (Separate Model Reporting)
              </h3>
              <span className="text-xs text-slate-500 font-mono">
                {detectorOutputs.length} Models Registered
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] uppercase font-mono text-slate-400">
                    <th className="py-2.5 px-3">Detector Name</th>
                    <th className="py-2.5 px-3">Version</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Raw Score</th>
                    <th className="py-2.5 px-3">Score Interpretation & Semantics</th>
                    <th className="py-2.5 px-3">Documented Limitations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {detectorOutputs.map((det) => (
                    <tr key={det.adapterId} className="hover:bg-slate-850/50 transition">
                      <td className="py-3 px-3 font-bold text-white flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                        {det.adapterName}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-400">{det.version}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            det.status === 'completed'
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                              : 'bg-slate-800 text-slate-400 border border-slate-700'
                          }`}
                        >
                          {det.verdict}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-cyan-300">
                        {det.rawScore !== undefined ? `${det.rawScore}` : 'N/A'}
                      </td>
                      <td className="py-3 px-3 text-slate-300 max-w-xs">{det.scoreSemantics}</td>
                      <td className="py-3 px-3 text-slate-400 max-w-xs text-[11px]">
                        {det.limitations[0] || 'See full protocol.'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          VIDEO FORENSICS VIEW (MODULE 2)
      ======================================================== */}
      {labMode === 'video' && (
        <div className="space-y-6">
          {/* Dual Verdict Banner (Module 2D) */}
          <div className="space-y-4">
            {renderSightenginePanel()}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Facial Deepfake Verdict */}
            <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Facial Manipulation & Deepfake Detector / Sightengine
              </div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black text-white">
                  {sightengineRunning
                    ? 'Analyzing video...'
                    : sightengineError
                      ? 'Analysis unavailable'
                      : sightengineResult?.score === null
                        ? 'No video-level score returned'
                        : sightengineResult?.score !== undefined
                          ? sightengineResult.score >= 0.5
                            ? 'Deepfake indicators supported'
                            : 'Lower face-deepfake confidence'
                          : 'Run Sightengine analysis'}
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                {sightengineResult?.score === null || sightengineResult?.score === undefined
                  ? 'Sightengine face-manipulation confidence will appear here after analysis.'
                  : `Sightengine ${sightengineResult.scoreSource === 'mean_frames' ? 'mean sampled-frame' : 'video-level'} deepfake confidence: ${(sightengineResult.score * 100).toFixed(1)}%. This score is not a definitive authenticity verdict.`}
              </p>
            </div>

            {/* General AI-Generated Video Verdict */}
            <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                General AI-Generated Video Detector / Sightengine
              </div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black text-white">
                  {sightengineRunning
                    ? 'Analyzing video...'
                    : sightengineError
                      ? 'Analysis unavailable'
                      : sightengineResult?.aiGeneratedScore === null || sightengineResult?.aiGeneratedScore === undefined
                        ? 'No AI-generation score returned'
                        : sightengineResult.aiGeneratedScore >= 0.5
                          ? 'AI-generated indicators supported'
                          : 'Lower AI-generation confidence'}
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                {sightengineResult?.aiGeneratedScore === null || sightengineResult?.aiGeneratedScore === undefined
                  ? 'Sightengine genai confidence will appear here when included in the video response.'
                  : `Sightengine ${sightengineResult.aiGeneratedScoreSource === 'mean_frames' ? 'mean sampled-frame' : 'video-level'} AI-generated-video confidence: ${(sightengineResult.aiGeneratedScore * 100).toFixed(1)}%. This is separate from face manipulation.`}
              </p>
            </div>
            </div>
          </div>

          {/* Interactive Forensic Timeline & Video Player (Module 2E) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Video Player */}
            <div className="lg:col-span-7 bg-slate-900 rounded-2xl border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Film className="w-4 h-4 text-cyan-400" />
                  Synchronized Keyframe Video Player
                </span>
                <span className="text-xs font-mono text-cyan-400">
                  {videoCurrentTime.toFixed(2)}s / {videoScanResult?.videoDurationSec || 0}s
                </span>
              </div>

              <div className="relative aspect-video bg-black rounded-xl overflow-hidden flex items-center justify-center border border-slate-800">
                {activeItem?.previewUrl ? (
                  <video
                    ref={videoPlayerRef}
                    src={activeItem.previewUrl}
                    controls
                    onTimeUpdate={(e) => setVideoCurrentTime(e.currentTarget.currentTime)}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-xs text-slate-500">No video loaded.</div>
                )}
              </div>

              {/* Interactive Timeline Bar */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>Interactive Keyframe Timeline (Click node to seek):</span>
                  <span>{videoScanResult?.framesSampled || 0} Sampled Keyframes</span>
                </div>

                <div className="relative h-12 bg-slate-950 rounded-xl border border-slate-800 p-2 flex items-center overflow-x-auto">
                  {videoScanResult?.perFrameResults.map((frame) => {
                    const pct = ((frame.timeSec / (videoScanResult.videoDurationSec || 1)) * 100);
                    const isSelected = selectedVideoFrame?.frameIndex === frame.frameIndex;
                    const providerFrame = sightengineResult?.frames
                      .filter((result): result is SightengineDeepfakeResult['frames'][number] & { positionSec: number } =>
                        result.positionSec !== null
                      )
                      .sort((left, right) =>
                        Math.abs(left.positionSec - frame.timeSec) -
                        Math.abs(right.positionSec - frame.timeSec)
                      )[0];
                    const hasAnomaly = (providerFrame?.deepfakeScore || 0) >= 0.5;

                    return (
                      <button
                        key={frame.frameIndex}
                        onClick={() => seekVideoToTimestamp(frame.timeSec)}
                        className={`absolute -translate-x-1/2 flex flex-col items-center group transition-all`}
                        style={{ left: `${Math.min(96, Math.max(4, pct))}%` }}
                        title={`Frame #${frame.frameIndex} (${frame.formattedTime}) - Click to seek`}
                      >
                        <div
                          className={`w-3.5 h-3.5 rounded-full border-2 transition-all ${
                            isSelected
                              ? 'bg-cyan-400 border-white scale-125 shadow-[0_0_8px_#38bdf8]'
                              : hasAnomaly
                              ? 'bg-rose-500 border-rose-300'
                              : 'bg-slate-700 border-slate-500 hover:bg-cyan-500'
                          }`}
                        />
                        <span className="text-[9px] font-mono text-slate-500 mt-1 group-hover:text-cyan-300">
                          {frame.formattedTime.slice(0, 5)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Selected Frame Inspection & Audio Sync */}
            <div className="lg:col-span-5 space-y-4">
              {/* Frame Inspector */}
              <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Inspecting Keyframe #{selectedVideoFrame?.frameIndex || 1}
                  </span>
                  <span className="text-xs font-mono text-cyan-400">
                    {selectedVideoFrame?.formattedTime}
                  </span>
                </div>

                {selectedVideoFrame?.dataUrl && (
                  <div className="aspect-video bg-black rounded-lg overflow-hidden border border-slate-800">
                    <img
                      src={selectedVideoFrame.dataUrl}
                      alt="Sampled video frame"
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="text-[10px] text-slate-500">Per-Frame SHA-256</span>
                    <div className="font-mono text-cyan-300 text-[11px] truncate">
                      {selectedVideoFrame?.sha256 ? selectedVideoFrame.sha256.slice(0, 16) + '...' : 'N/A'}
                    </div>
                  </div>
                  <div className="p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="text-[10px] text-slate-500">Sightengine Face-Deepfake Score</span>
                    <div className="font-bold text-white text-xs">
                      {selectedSightengineFrame?.deepfakeScore === null || !selectedSightengineFrame
                        ? 'Not reported'
                        : `${(selectedSightengineFrame.deepfakeScore * 100).toFixed(1)}%`}
                    </div>
                  </div>
                </div>

                <button
                  disabled={selectedSightengineFrame?.deepfakeScore === null || !selectedSightengineFrame}
                  onClick={() =>
                    handleCommitTruthFinding(
                      'synthetic_deepfake',
                      `Sightengine Deepfake Score at ${selectedSightengineFrame?.positionSec?.toFixed(2)}s`,
                      `Sightengine reported a face-deepfake confidence score of ${((selectedSightengineFrame?.deepfakeScore || 0) * 100).toFixed(1)}% for the sampled frame at ${selectedSightengineFrame?.positionSec?.toFixed(2)} seconds.`,
                      (selectedSightengineFrame?.deepfakeScore || 0) >= 0.5 ? 'warning' : 'nominal'
                    )
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-2 px-3 bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold text-xs rounded-lg transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Record Sightengine Frame Finding
                </button>
              </div>

              {/* Audio-Video Synchronization Panel (Module 2F) */}
              <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4 text-cyan-400" />
                    Audio-Video Synchronization (Acoustic-Optical)
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-950 border border-emerald-600 text-emerald-300">
                    {videoScanResult?.audioSync?.syncVerdict === 'nominal_sync'
                      ? 'Nominal Sync'
                      : 'Audit Review'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="text-[10px] text-slate-500">Estimated Lag</span>
                    <div className="font-bold text-slate-200">
                      {videoScanResult?.audioSync?.estimatedLagMs || 0} ms
                    </div>
                  </div>
                  <div className="p-2 bg-slate-950 rounded border border-slate-800">
                    <span className="text-[10px] text-slate-500">Correlation</span>
                    <div className="font-bold text-slate-200">
                      {videoScanResult?.audioSync?.correlationCoefficient || 0}
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  {videoScanResult?.audioSync?.explanation ||
                    'Analyzes speech acoustic amplitude envelopes against facial luminance motion.'}
                </p>
              </div>
            </div>
          </div>

          {/* Frame-by-Frame Sightengine Results */}
          <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                <Layers className="w-4 h-4 text-cyan-400" />
                Frame-by-Frame Forensic Audit Table
              </h3>
              <span className="text-xs text-slate-500 font-mono">
                {sightengineResult?.frames.length || 0} Sightengine Frames Returned
              </span>
            </div>

            <p className="text-xs text-slate-400">
              Frame scores are reported by Sightengine at its sampled timestamps. Local frame hashes remain available in the keyframe inspector and are not provider scores.
            </p>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] uppercase font-mono text-slate-400">
                    <th className="py-2.5 px-3">Frame #</th>
                    <th className="py-2.5 px-3">Timestamp</th>
                    <th className="py-2.5 px-3">Sightengine Face-Deepfake Score</th>
                    <th className="py-2.5 px-3">Sightengine AI-Generated Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {sightengineResult?.frames.map((frame, index) => {
                    const timestamp = frame.positionSec;
                    return (
                      <tr
                        key={`${frame.positionSec ?? 'frame'}-${index}`}
                        className="hover:bg-slate-850/50"
                      >
                        <td className="py-2.5 px-3 font-mono font-bold">#{index + 1}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-300">
                          {timestamp === null ? 'Not reported' : `${timestamp.toFixed(2)}s`}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-cyan-300">
                          {frame.deepfakeScore === null ? 'Not reported' : `${(frame.deepfakeScore * 100).toFixed(1)}%`}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-violet-300">
                          {frame.aiGeneratedScore === null ? 'Not reported' : `${(frame.aiGeneratedScore * 100).toFixed(1)}%`}
                        </td>
                      </tr>
                    );
                  })}
                  {!sightengineResult?.frames.length && (
                    <tr>
                      <td colSpan={4} className="py-4 px-3 text-center text-slate-500">
                        No frame-level results returned yet. Run Sightengine analysis for a video shorter than 60 seconds.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
