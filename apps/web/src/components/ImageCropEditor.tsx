'use client';

import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Eye } from 'lucide-react';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const MIN_CROP = 0.12;

function clampCrop(c: CropRect): CropRect {
  const width = Math.max(MIN_CROP, Math.min(1, c.width));
  const height = Math.max(MIN_CROP, Math.min(1, c.height));
  const x = Math.max(0, Math.min(1 - width, c.x));
  const y = Math.max(0, Math.min(1 - height, c.y));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
  };
}

/**
 * Interactive mouse/touch cropper that pre-applies rotation to match backend sharp()
 * coordinates 1:1 and provides live visual crop framing + cropped output preview.
 */
export function ImageCropEditor({
  file,
  rotate = 0,
  crop,
  grayscale = false,
  compact = false,
  onChange,
}: {
  file: File;
  rotate?: number;
  crop: CropRect;
  grayscale?: boolean;
  compact?: boolean;
  onChange: (next: CropRect) => void;
}) {
  const [rotatedUrl, setRotatedUrl] = useState<string | null>(null);
  const [previewCropped, setPreviewCropped] = useState(false);
  const [croppedPreviewUrl, setCroppedPreviewUrl] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const dragStateRef = useRef<{
    mode: DragMode;
    startClientX: number;
    startClientY: number;
    startCrop: CropRect;
  }>({
    mode: null,
    startClientX: 0,
    startClientY: 0,
    startCrop: crop,
  });

  // Render rotated image to an offscreen canvas so crop ratios map 1:1 with server sharp()
  useEffect(() => {
    let cancelled = false;
    const objUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      if (cancelled) return;
      const deg = ((rotate % 360) + 360) % 360;
      const swap = deg === 90 || deg === 270;
      const maxDim = 900;
      const rawW = swap ? img.height : img.width;
      const rawH = swap ? img.width : img.height;
      const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
      const canvasW = Math.max(1, Math.round(rawW * scale));
      const canvasH = Math.max(1, Math.round(rawH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.translate(canvasW / 2, canvasH / 2);
      ctx.rotate((deg * Math.PI) / 180);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);

      setRotatedUrl(canvas.toDataURL('image/jpeg', 0.9));
    };

    img.src = objUrl;
    return () => {
      cancelled = true;
      URL.revokeObjectURL(objUrl);
    };
  }, [file, rotate]);

  // Generate cropped output preview whenever user toggles Preview Cropped
  useEffect(() => {
    if (!previewCropped || !rotatedUrl) {
      setCroppedPreviewUrl(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const sx = Math.round(crop.x * img.width);
      const sy = Math.round(crop.y * img.height);
      const sw = Math.max(4, Math.round(crop.width * img.width));
      const sh = Math.max(4, Math.round(crop.height * img.height));

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      setCroppedPreviewUrl(canvas.toDataURL('image/jpeg', 0.92));
    };
    img.src = rotatedUrl;
    return () => {
      cancelled = true;
    };
  }, [previewCropped, rotatedUrl, crop]);

  function startDrag(mode: DragMode, e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: crop,
    };
  }

  function handlePointerMove(e: React.PointerEvent) {
    const st = dragStateRef.current;
    if (!st.mode || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - st.startClientX) / rect.width;
    const dy = (e.clientY - st.startClientY) / rect.height;
    const s = st.startCrop;

    let next: CropRect = { ...s };
    if (st.mode === 'move') {
      next.x = s.x + dx;
      next.y = s.y + dy;
      onChange(clampCrop(next));
      return;
    }

    const rightEdge = s.x + s.width;
    const bottomEdge = s.y + s.height;

    if (st.mode === 'nw') {
      const nx = Math.max(0, Math.min(rightEdge - MIN_CROP, s.x + dx));
      const ny = Math.max(0, Math.min(bottomEdge - MIN_CROP, s.y + dy));
      next = { x: nx, y: ny, width: rightEdge - nx, height: bottomEdge - ny };
    } else if (st.mode === 'ne') {
      const nRight = Math.min(1, Math.max(s.x + MIN_CROP, rightEdge + dx));
      const ny = Math.max(0, Math.min(bottomEdge - MIN_CROP, s.y + dy));
      next = { x: s.x, y: ny, width: nRight - s.x, height: bottomEdge - ny };
    } else if (st.mode === 'sw') {
      const nx = Math.max(0, Math.min(rightEdge - MIN_CROP, s.x + dx));
      const nBottom = Math.min(1, Math.max(s.y + MIN_CROP, bottomEdge + dy));
      next = { x: nx, y: s.y, width: rightEdge - nx, height: nBottom - s.y };
    } else if (st.mode === 'se') {
      const nRight = Math.min(1, Math.max(s.x + MIN_CROP, rightEdge + dx));
      const nBottom = Math.min(1, Math.max(s.y + MIN_CROP, bottomEdge + dy));
      next = { x: s.x, y: s.y, width: nRight - s.x, height: nBottom - s.y };
    }

    onChange(clampCrop(next));
  }

  function endDrag() {
    dragStateRef.current.mode = null;
  }

  const isCropped =
    crop.x > 0.005 ||
    crop.y > 0.005 ||
    crop.width < 0.995 ||
    crop.height < 0.995;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-600">
          {previewCropped
            ? 'Cropped Output Preview'
            : 'Drag corners or frame to crop'}
        </span>
        <div className="flex items-center gap-1.5">
          {isCropped && (
            <>
              <button
                type="button"
                onClick={() => setPreviewCropped((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold transition ${
                  previewCropped
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Eye className="h-3 w-3" />
                {previewCropped ? 'Edit Crop' : 'Preview Cropped'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewCropped(false);
                  onChange({ x: 0, y: 0, width: 1, height: 1 });
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-900/5 p-3">
        {!rotatedUrl ? (
          <div className="py-10 text-xs text-slate-500">Loading preview...</div>
        ) : previewCropped && croppedPreviewUrl ? (
          <img
            src={croppedPreviewUrl}
            alt="Cropped preview"
            className={`${compact ? 'max-h-48' : 'max-h-72'} rounded border border-slate-300 bg-white object-contain shadow-sm`}
            style={{ filter: grayscale ? 'grayscale(100%)' : 'none' }}
          />
        ) : (
          <div
            ref={containerRef}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className="relative inline-block select-none overflow-hidden rounded border border-slate-300 bg-white shadow-sm"
            style={{ touchAction: 'none' }}
          >
            <img
              src={rotatedUrl}
              alt="Crop canvas"
              draggable={false}
              className={`block ${compact ? 'max-h-52' : 'max-h-72'} w-auto max-w-full pointer-events-none`}
              style={{ filter: grayscale ? 'grayscale(100%)' : 'none' }}
            />

            {/* Dimmed outer areas */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 bg-slate-950/55"
              style={{ height: `${crop.y * 100}%` }}
            />
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 bg-slate-950/55"
              style={{ height: `${Math.max(0, 1 - crop.y - crop.height) * 100}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 bg-slate-950/55"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${crop.x * 100}%`,
              }}
            />
            <div
              className="pointer-events-none absolute right-0 bg-slate-950/55"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${Math.max(0, 1 - crop.x - crop.width) * 100}%`,
              }}
            />

            {/* Interactive Crop Selection Box */}
            <div
              onPointerDown={(e) => startDrag('move', e)}
              className="absolute cursor-move border-2 border-blue-500 shadow-[0_0_0_1px_rgba(255,255,255,0.85)]"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
              }}
            >
              {/* Rule of thirds visual guides */}
              <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/40" />
              <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/40" />
              <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/40" />
              <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/40" />

              {/* Corner Resize Handles */}
              <button
                type="button"
                aria-label="Resize top-left crop"
                onPointerDown={(e) => startDrag('nw', e)}
                className="absolute -left-2 -top-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow"
              />
              <button
                type="button"
                aria-label="Resize top-right crop"
                onPointerDown={(e) => startDrag('ne', e)}
                className="absolute -right-2 -top-2 h-4 w-4 cursor-nesw-resize rounded-full border-2 border-white bg-blue-600 shadow"
              />
              <button
                type="button"
                aria-label="Resize bottom-left crop"
                onPointerDown={(e) => startDrag('sw', e)}
                className="absolute -bottom-2 -left-2 h-4 w-4 cursor-nesw-resize rounded-full border-2 border-white bg-blue-600 shadow"
              />
              <button
                type="button"
                aria-label="Resize bottom-right crop"
                onPointerDown={(e) => startDrag('se', e)}
                className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow"
              />
            </div>
          </div>
        )}
      </div>

      {/* Edge-trim percentages + fine-tuning sliders */}
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 sm:grid-cols-4">
        <label className="block">
          Left ({Math.round(crop.x * 100)}%)
          <input
            type="range"
            min={0}
            max={0.7}
            step={0.01}
            value={crop.x}
            onChange={(e) => {
              const nx = Number(e.target.value);
              const maxW = 1 - nx;
              onChange(
                clampCrop({
                  ...crop,
                  x: nx,
                  width: Math.max(MIN_CROP, Math.min(crop.width, maxW)),
                }),
              );
            }}
            className="w-full accent-blue-600"
          />
        </label>
        <label className="block">
          Top ({Math.round(crop.y * 100)}%)
          <input
            type="range"
            min={0}
            max={0.7}
            step={0.01}
            value={crop.y}
            onChange={(e) => {
              const ny = Number(e.target.value);
              const maxH = 1 - ny;
              onChange(
                clampCrop({
                  ...crop,
                  y: ny,
                  height: Math.max(MIN_CROP, Math.min(crop.height, maxH)),
                }),
              );
            }}
            className="w-full accent-blue-600"
          />
        </label>
        <label className="block">
          Right Trim ({Math.round(Math.max(0, 1 - crop.x - crop.width) * 100)}%)
          <input
            type="range"
            min={0}
            max={0.7}
            step={0.01}
            value={Math.max(0, 1 - crop.x - crop.width)}
            onChange={(e) => {
              const rTrim = Number(e.target.value);
              onChange(
                clampCrop({
                  ...crop,
                  width: Math.max(MIN_CROP, 1 - crop.x - rTrim),
                }),
              );
            }}
            className="w-full accent-blue-600"
          />
        </label>
        <label className="block">
          Bottom Trim ({Math.round(Math.max(0, 1 - crop.y - crop.height) * 100)}%)
          <input
            type="range"
            min={0}
            max={0.7}
            step={0.01}
            value={Math.max(0, 1 - crop.y - crop.height)}
            onChange={(e) => {
              const bTrim = Number(e.target.value);
              onChange(
                clampCrop({
                  ...crop,
                  height: Math.max(MIN_CROP, 1 - crop.y - bTrim),
                }),
              );
            }}
            className="w-full accent-blue-600"
          />
        </label>
      </div>
    </div>
  );
}
