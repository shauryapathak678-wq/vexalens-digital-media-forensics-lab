import React, { useState } from 'react';
import { EvidenceItem } from '@/types/forensics';
import { verifyHashesMatch, formatShortHash } from '@/lib/forensics/crypto';
import {
  Columns2,
  CheckCircle2,
  AlertTriangle,
  Sliders,
  Sparkles,
} from 'lucide-react';

interface MediaComparisonViewProps {
  evidenceList: EvidenceItem[];
}

export const MediaComparisonView: React.FC<MediaComparisonViewProps> = ({ evidenceList }) => {
  const images = evidenceList.filter((e) => e.mediaType === 'image');

  const defaultOriginal = images.find((i) => i.isOriginal) || images[1] || images[0];
  const defaultSuspect = images.find((i) => !i.isOriginal) || images[0];

  const [originalItem, setOriginalItem] = useState<EvidenceItem | undefined>(defaultOriginal);
  const [suspectItem, setSuspectItem] = useState<EvidenceItem | undefined>(defaultSuspect);

  // Split-slider position (0 to 100%)
  const [sliderPos, setSliderPos] = useState<number>(50);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const hashMatch = originalItem && suspectItem
    ? verifyHashesMatch(originalItem.sha256Hash, suspectItem.sha256Hash)
    : false;

  const handleSliderMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    setSliderPos((x / rect.width) * 100);
  };

  if (!originalItem || !suspectItem) {
    return (
      <div className="p-8 text-center space-y-3">
        <p className="text-slate-400 text-sm">Need at least two evidence items to perform comparative forensic analysis.</p>
      </div>
    );
  }

  const origMeta = originalItem.metadata || {};
  const suspMeta = suspectItem.metadata || {};

  const comparisonFields = [
    { label: 'Camera Hardware Make', orig: origMeta.cameraMake || 'N/A', susp: suspMeta.cameraMake || 'N/A' },
    { label: 'Camera Hardware Model', orig: origMeta.cameraModel || 'N/A', susp: suspMeta.cameraModel || 'N/A' },
    { label: 'Software / CreatorTool', orig: origMeta.software || 'N/A', susp: suspMeta.software || 'N/A' },
    {
      label: 'Raster Dimensions',
      orig: origMeta.dimensions ? `${origMeta.dimensions.width}×${origMeta.dimensions.height} px` : 'N/A',
      susp: suspMeta.dimensions ? `${origMeta.dimensions?.width}×${origMeta.dimensions?.height} px` : 'N/A',
    },
    { label: 'ISO Sensitivity', orig: String(origMeta.iso || 'N/A'), susp: String(suspMeta.iso || 'N/A') },
    { label: 'Focal Length', orig: origMeta.focalLength || 'N/A', susp: suspMeta.focalLength || 'N/A' },
    { label: 'Date/Time Original', orig: origMeta.dateTimeOriginal || 'N/A', susp: suspMeta.dateTimeOriginal || 'N/A' },
    { label: 'Color Space', orig: origMeta.colorSpace || 'sRGB', susp: suspMeta.colorSpace || 'sRGB' },
  ];

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="text-xs font-mono text-cyan-400">
            EVIDENCE COMPARISON & ARTIFACT RECONCILIATION
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100 mt-1">
            Original Baseline vs. Suspect Media Comparator
          </h1>
        </div>

        {/* Pickers */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-400">Baseline (Left):</span>
            <select
              value={originalItem.id}
              onChange={(e) => {
                const target = images.find((i) => i.id === e.target.value);
                if (target) setOriginalItem(target);
              }}
              className="bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
            >
              {images.map((img) => (
                <option key={img.id} value={img.id}>
                  {img.fileName} ({img.isOriginal ? 'Baseline' : 'Suspect'})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-400">Suspect (Right):</span>
            <select
              value={suspectItem.id}
              onChange={(e) => {
                const target = images.find((i) => i.id === e.target.value);
                if (target) setSuspectItem(target);
              }}
              className="bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
            >
              {images.map((img) => (
                <option key={img.id} value={img.id}>
                  {img.fileName} ({img.isOriginal ? 'Baseline' : 'Suspect'})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Cryptographic Hash Comparison Banner */}
      <div className="p-4 rounded-lg bg-slate-900/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
            Bitstream Cryptographic Parity
          </div>
          <div className="flex items-center gap-2 text-xs">
            {hashMatch ? (
              <span className="flex items-center gap-1.5 font-bold text-emerald-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>IDENTICAL SHA-256 HASHES (Files are bit-for-bit identical)</span>
              </span>
            ) : (
              <span className="flex items-center gap-1.5 font-bold text-rose-400">
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                <span>CRYPTOGRAPHIC HASH DIVERGENCE (Files possess distinct bitstreams)</span>
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-slate-400">
          <div>
            <span className="text-slate-400">Baseline: </span>
            <span className="text-slate-200">{formatShortHash(originalItem.sha256Hash, 8, 8)}</span>
          </div>
          <div>
            <span className="text-slate-400">Suspect: </span>
            <span className="text-slate-200">{formatShortHash(suspectItem.sha256Hash, 8, 8)}</span>
          </div>
        </div>
      </div>

      {/* Interactive Split Curtain Viewer */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="font-semibold text-slate-200">Interactive Split Slider Inspection</span>
          <span>Drag cursor across image or use slider below</span>
        </div>

        <div
          onMouseDown={() => setIsDragging(true)}
          onMouseUp={() => setIsDragging(false)}
          onMouseLeave={() => setIsDragging(false)}
          onMouseMove={handleSliderMove}
          className="relative h-[480px] w-full rounded-lg overflow-hidden border border-slate-800 bg-black cursor-ew-resize select-none flex items-center justify-center"
        >
          {/* Suspect Image (Full Background) */}
          <img
            src={suspectItem.previewUrl}
            alt="Suspect"
            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
          />

          {/* Original Image (Clipped by slider position) */}
          <div
            className="absolute inset-0 overflow-hidden pointer-events-none"
            style={{ width: `${sliderPos}%` }}
          >
            <img
              src={originalItem.previewUrl}
              alt="Baseline"
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
              style={{ width: '100%', maxWidth: 'none' }}
            />
          </div>

          {/* Vertical Divider Line */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-lg pointer-events-none z-10"
            style={{ left: `${sliderPos}%` }}
          >
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-cyan-400 border-2 border-slate-950 flex items-center justify-center shadow-md">
              <Sliders className="w-3 h-3 text-slate-950" />
            </div>
          </div>

          {/* Labels on corners */}
          <div className="absolute bottom-3 left-3 bg-slate-950/80 border border-slate-800 text-[10px] font-mono text-cyan-300 px-2 py-1 rounded pointer-events-none">
            BASELINE: {originalItem.fileName}
          </div>
          <div className="absolute bottom-3 right-3 bg-slate-950/80 border border-slate-800 text-[10px] font-mono text-rose-300 px-2 py-1 rounded pointer-events-none">
            SUSPECT: {suspectItem.fileName}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
          <span>0% Baseline</span>
          <input
            type="range"
            min="0"
            max="100"
            value={sliderPos}
            onChange={(e) => setSliderPos(parseFloat(e.target.value))}
            className="w-1/2 accent-cyan-400 cursor-pointer"
          />
          <span>100% Suspect</span>
        </div>
      </div>

      {/* Metadata Difference Matrix */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-200">Metadata Parity & Discrepancy Matrix</h3>

        <div className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-slate-400 font-medium">
                <th className="py-2.5 px-4">METADATA PARAMETER</th>
                <th className="py-2.5 px-4">BASELINE ARTIFACT</th>
                <th className="py-2.5 px-4">SUSPECT ARTIFACT</th>
                <th className="py-2.5 px-4 text-right">PARITY STATUS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {comparisonFields.map((field, idx) => {
                const isMatch = field.orig.trim().toLowerCase() === field.susp.trim().toLowerCase();
                return (
                  <tr key={idx} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-2.5 px-4 font-sans font-medium text-slate-300">{field.label}</td>
                    <td className="py-2.5 px-4 text-slate-200 truncate max-w-xs">{field.orig}</td>
                    <td className="py-2.5 px-4 text-slate-200 truncate max-w-xs">{field.susp}</td>
                    <td className="py-2.5 px-4 text-right font-sans">
                      {isMatch ? (
                        <span className="text-emerald-400 font-medium">Matching</span>
                      ) : (
                        <span className="text-rose-400 font-semibold">Discrepancy</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
