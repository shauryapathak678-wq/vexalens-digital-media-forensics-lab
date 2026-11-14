import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AudioLines, Check, Clock3, Info, ScanFace, Video } from 'lucide-react';
import { EvidenceItem, AnalysisFinding } from '@/types/forensics';
import { analyzeLipSyncActivity, LipSyncActivityReport, NormalizedRegion } from '@/lib/forensics/lipSync';

interface LipSyncInvestigatorViewProps {
  evidenceList: EvidenceItem[];
  selectedItem?: EvidenceItem;
  onSelectEvidence: (item: EvidenceItem) => void;
  onAddFinding: (finding: Omit<AnalysisFinding, 'id' | 'createdAt'>) => void;
}

const REGION_WIDTH = 0.2;
const REGION_HEIGHT = 0.14;

function getVideoContentBounds(video: HTMLVideoElement, container: HTMLElement) {
  const bounds = container.getBoundingClientRect();
  const aspect = video.videoWidth / video.videoHeight;
  const containerAspect = bounds.width / bounds.height;
  const width = aspect > containerAspect ? bounds.width : bounds.height * aspect;
  const height = aspect > containerAspect ? bounds.width / aspect : bounds.height;
  return {
    left: bounds.left + (bounds.width - width) / 2,
    top: bounds.top + (bounds.height - height) / 2,
    width,
    height,
  };
}

export const LipSyncInvestigatorView: React.FC<LipSyncInvestigatorViewProps> = ({
  evidenceList,
  selectedItem,
  onSelectEvidence,
  onAddFinding,
}) => {
  const videoEvidence = evidenceList.filter((item) => item.mediaType === 'video');
  const activeItem = selectedItem?.mediaType === 'video' ? selectedItem : videoEvidence[0];
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [selectingRegion, setSelectingRegion] = useState(false);
  const [region, setRegion] = useState<NormalizedRegion | null>(null);
  const [report, setReport] = useState<LipSyncActivityReport | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  useEffect(() => {
    setRegion(null);
    setReport(null);
    setError('');
    setSaved(false);
    setCurrentTime(0);
  }, [activeItem?.id]);

  const selectedTime = currentTime;
  const normalizedSignals = useMemo(() => {
    if (!report) return null;
    const maxAudio = Math.max(...report.samples.map((sample) => sample.audioRms), 0.000001);
    const maxMotion = Math.max(...report.samples.map((sample) => sample.visualMotion), 0.000001);
    return {
      audio: report.samples.map((sample) => sample.audioRms / maxAudio),
      motion: report.samples.map((sample) => sample.visualMotion / maxMotion),
    };
  }, [report]);
  const regionStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!region || !videoRef.current || !previewRef.current) return undefined;
    const video = videoRef.current;
    if (!video.videoWidth || !video.videoHeight) return undefined;
    const content = getVideoContentBounds(video, previewRef.current);
    const container = previewRef.current.getBoundingClientRect();
    return {
      left: `${((content.left - container.left + region.x * content.width) / container.width) * 100}%`,
      top: `${((content.top - container.top + region.y * content.height) / container.height) * 100}%`,
      width: `${(region.width * content.width / container.width) * 100}%`,
      height: `${(region.height * content.height / container.height) * 100}%`,
    };
  }, [region]);

  const handleRegionClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const video = videoRef.current;
    const container = previewRef.current;
    if (!selectingRegion || !video || !container || !video.videoWidth || !video.videoHeight) return;
    const bounds = getVideoContentBounds(video, container);
    const centerX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const centerY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    const x = Math.max(0, Math.min(1 - REGION_WIDTH, centerX - REGION_WIDTH / 2));
    const y = Math.max(0, Math.min(1 - REGION_HEIGHT, centerY - REGION_HEIGHT / 2));
    setRegion({ x, y, width: REGION_WIDTH, height: REGION_HEIGHT });
    setReport(null);
    setError('');
    setSelectingRegion(false);
  };

  const handleAnalyze = async () => {
    if (!activeItem || !region) return;
    setIsAnalyzing(true);
    setError('');
    setSaved(false);
    try {
      const result = await analyzeLipSyncActivity(activeItem.previewUrl, region);
      setReport(result);
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : 'Audio-video timing analysis failed.');
      setReport(null);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRecordFinding = () => {
    if (!activeItem || !report) return;
    const { comparison } = report;
    const lagDescription = comparison.visualLagSec === null
      ? 'No stable correlation could be calculated from the sampled signals.'
      : `The strongest tested activity correlation was ${comparison.correlation?.toFixed(3)} at a visual lag of ${comparison.visualLagSec.toFixed(2)} seconds (positive values indicate the sampled visual-region activity follows audio energy).`;
    onAddFinding({
      investigationId: activeItem.investigationId,
      evidenceId: activeItem.id,
      title: 'Audio-video activity timing review',
      severity: 'informational',
      category: 'audio_signal',
      observedEvidence: `${lagDescription} Audio RMS energy was compared with frame-to-frame luminance changes in investigator-selected region x=${region?.x.toFixed(3)}, y=${region?.y.toFixed(3)}, width=${region?.width.toFixed(3)}, height=${region?.height.toFixed(3)}. ${comparison.sampleCount} paired samples at ${report.sampleIntervalSec}s intervals over ${report.analyzedDurationSec.toFixed(1)}s.`,
      plainEnglishSummary: 'This review compares audio loudness changes with visual changes in the selected video region. It is a timing aid, not a speech or lip-reading result.',
      detectionMethod: 'Browser media-element Web Audio RMS energy and sampled-frame luminance-difference correlation',
      detectorVersion: 'VexaLens-AV-Activity-v1',
      limitations: 'No speech-activity detector, face detector, mouth landmark tracker, or validated lip-sync model is configured. Audio energy is not equivalent to speech, and motion in the selected region is not proof of mouth movement. Edits, dubbing, compression, camera motion, occlusion, and recording offsets may affect the measurements. This result cannot determine authenticity or whether audio and video depict the same speaker.',
      potentialFalsePositives: 'Background sounds, camera movement, lighting changes, scene edits, or other motion within the selected region can produce activity correlation or mismatch.',
      unresolvedQuestions: 'Is the selected region a visible mouth? Is speech present during the measured intervals? Are the audio and video tracks original and continuously recorded?',
      recommendedNextSteps: 'Review the synchronized video and audio manually; confirm the selected region and compare against an original source recording if available.',
    });
    setSaved(true);
  };

  if (!activeItem) {
    return (
      <main className="mx-auto max-w-4xl p-6 sm:p-10">
        <div className="vl-surface p-8 text-center">
          <Video className="mx-auto h-9 w-9 text-cyan-300" />
          <h1 className="mt-4 text-xl font-bold">Audio-video timing investigator</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-[var(--vl-text-secondary)]">
            Ingest a video with a decodable audio track to compare audio energy with motion in a region selected by the investigator.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 text-[var(--vl-text-primary)] sm:p-7">
      <header className="space-y-2">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[.2em] text-[var(--vl-ice-cyan)]">
          <AudioLines className="h-4 w-4" /> Audio-video timing review
        </p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Compare track activity over time</h1>
        <p className="max-w-3xl text-sm leading-6 text-[var(--vl-text-secondary)]">
          This tool measures decoded audio energy and frame-to-frame visual change in a region you select. It does not identify speech or verify mouth movement, and it does not determine whether a video is authentic.
        </p>
      </header>

      <section className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,.8fr)]">
        <div className="vl-surface space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-[var(--vl-text-dim)]">Selected evidence</p>
              <p className="truncate text-sm font-semibold">{activeItem.fileName}</p>
            </div>
            {videoEvidence.length > 1 && (
              <select
                className="max-w-full rounded-lg border border-[var(--vl-border)] bg-[var(--vl-surface-elevated)] px-3 py-2 text-xs"
                value={activeItem.id}
                onChange={(event) => {
                  const item = videoEvidence.find((candidate) => candidate.id === event.target.value);
                  if (item) {
                    setRegion(null);
                    setReport(null);
                    setError('');
                    onSelectEvidence(item);
                  }
                }}
                aria-label="Select video"
              >
                {videoEvidence.map((item) => <option key={item.id} value={item.id}>{item.fileName}</option>)}
              </select>
            )}
          </div>

          <div
            ref={previewRef}
            className={`relative aspect-video overflow-hidden rounded-xl border bg-black ${selectingRegion ? 'cursor-crosshair border-cyan-400' : 'border-[var(--vl-border)]'}`}
            onClick={handleRegionClick}
            aria-label={selectingRegion ? 'Click the mouth or visual region to inspect' : undefined}
          >
            <video
              key={activeItem.id}
              ref={videoRef}
              className="h-full w-full object-contain"
              src={activeItem.previewUrl}
              controls
              preload="metadata"
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
            />
            {region && (
              <div
                className="pointer-events-none absolute border-2 border-cyan-300 bg-cyan-300/10 shadow-[0_0_0_1px_rgba(0,0,0,.7)]"
                style={regionStyle}
              />
            )}
            {selectingRegion && (
              <div className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-950/85 px-2 py-1 text-[10px] text-cyan-100">
                Click the center of the visible mouth or region to inspect
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectingRegion(true)}
              className="vl-btn-secondary text-xs"
            >
              <ScanFace className="h-4 w-4" /> {region ? 'Choose region again' : 'Select visual region'}
            </button>
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={!region || isAnalyzing}
              className="vl-btn-primary text-xs disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isAnalyzing ? 'Sampling activity…' : 'Analyze activity timing'}
            </button>
          </div>
        </div>

        <aside className="space-y-4">
          <div className="vl-surface space-y-3 p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Info className="h-4 w-4 text-cyan-300" /> Method status</h2>
            <p className="text-xs leading-5 text-[var(--vl-text-secondary)]">
              Uses browser media playback with a Web Audio analyser and canvas sampling at 2 frames per second. The comparison is limited to the first 60 seconds and the region you select.
            </p>
            <ul className="space-y-2 text-xs text-[var(--vl-text-secondary)]">
              <li className="flex items-start gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />Audio RMS energy can be measured when its codec is supported.</li>
              <li className="flex items-start gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />Frame-to-frame luminance change is measured in the selected region.</li>
              <li className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />Speech detection and mouth-landmark tracking are unavailable.</li>
            </ul>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-950/25 p-4 text-xs leading-5 text-rose-200">
              {error}
            </div>
          )}

          {report && (
            <div className="vl-surface space-y-3 p-4">
              <h2 className="text-sm font-semibold">Measured comparison</h2>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div><dt className="text-[var(--vl-text-dim)]">Video</dt><dd className="mt-1 font-mono">{report.width} × {report.height}</dd></div>
                <div><dt className="text-[var(--vl-text-dim)]">Duration sampled</dt><dd className="mt-1 font-mono">{report.analyzedDurationSec.toFixed(1)}s / {report.durationSec.toFixed(1)}s</dd></div>
                <div><dt className="text-[var(--vl-text-dim)]">Paired samples</dt><dd className="mt-1 font-mono">{report.comparison.sampleCount || report.samples.length}</dd></div>
                <div><dt className="text-[var(--vl-text-dim)]">Peak activity lag</dt><dd className="mt-1 font-mono">{report.comparison.visualLagSec === null ? 'Unavailable' : `${report.comparison.visualLagSec.toFixed(2)}s`}</dd></div>
                <div className="col-span-2"><dt className="text-[var(--vl-text-dim)]">Correlation (activity signals)</dt><dd className="mt-1 font-mono">{report.comparison.correlation === null ? 'Not calculable' : report.comparison.correlation.toFixed(3)}</dd></div>
              </dl>
              <p className="rounded-lg border border-amber-400/20 bg-amber-950/20 p-3 text-[11px] leading-5 text-amber-100/90">
                These measurements compare loudness and pixel change only. They are not speech-to-mouth synchronization scores and do not establish a discrepancy.
              </p>
              <button type="button" onClick={handleRecordFinding} className="vl-btn-secondary w-full text-xs">
                <Clock3 className="h-3.5 w-3.5" /> {saved ? 'Observation recorded' : 'Record observation'}
              </button>
            </div>
          )}
        </aside>
      </section>

      {report && normalizedSignals && (
        <section className="vl-surface space-y-4 p-4 sm:p-5">
          <div>
            <h2 className="text-sm font-semibold">Synchronized activity timeline</h2>
            <p className="mt-1 text-xs text-[var(--vl-text-dim)]">Select a sample to seek the video. Audio energy is not a speech detector.</p>
          </div>
          <div className="overflow-x-auto pb-1">
            <div className="flex h-16 min-w-full items-end gap-px" style={{ minWidth: `${report.samples.length * 4}px` }}>
              {report.samples.map((sample, index) => (
                <button
                  key={`${sample.timeSec}-${index}`}
                  type="button"
                  className="flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-sm px-px hover:bg-[var(--vl-surface-elevated)] focus-visible:z-10"
                  onClick={() => {
                    if (videoRef.current) {
                      videoRef.current.currentTime = sample.timeSec;
                      setCurrentTime(sample.timeSec);
                    }
                  }}
                  aria-label={`Seek to ${sample.timeSec.toFixed(1)} seconds`}
                  title={`${sample.timeSec.toFixed(1)}s`}
                >
                  <span className="w-full rounded-t-sm bg-sky-300/85" style={{ height: `${Math.max(2, normalizedSignals.audio[index] * 25)}px` }} />
                  <span className="w-full rounded-t-sm bg-cyan-300/85" style={{ height: `${Math.max(2, normalizedSignals.motion[index] * 25)}px` }} />
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-between font-mono text-[10px] text-[var(--vl-text-dim)]">
            <span>0.0s</span><span>{report.analyzedDurationSec.toFixed(1)}s</span>
          </div>
          <div className="flex flex-wrap gap-4 border-t border-[var(--vl-border)] pt-3 text-[10px] text-[var(--vl-text-secondary)]">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-sky-300" />Audio energy</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-cyan-300" />Selected-region pixel change</span>
            <span className="font-mono text-[var(--vl-text-dim)]">Current playback: {selectedTime.toFixed(2)}s</span>
          </div>
        </section>
      )}
    </main>
  );
};
