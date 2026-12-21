'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  CardLayoutFormat,
  ColorMode,
  computeCardSheetPlacement,
  CropRectNormalized,
} from '@printhub/shared';
import { loadRotatedImageCanvas } from '@/lib/canvasImage';

/**
 * Zero-lag 60fps local HTML5 canvas renderer for Aadhaar / College ID A4 sheets.
 * Mirrors computeCardSheetPlacement() from @printhub/shared so every slider/crop
 * adjustment updates instantaneously in-browser and matches server PDF output 1:1.
 */
export function CardSheetPreviewCanvas({
  frontFile,
  backFile,
  frontRotate,
  backRotate,
  frontCrop,
  backCrop,
  frontOffsetX,
  frontOffsetY,
  backOffsetX,
  backOffsetY,
  layoutFormat,
  colorMode,
  aadhaarMasked,
}: {
  frontFile: File;
  backFile?: File | null;
  frontRotate: number;
  backRotate: number;
  frontCrop: CropRectNormalized;
  backCrop: CropRectNormalized;
  frontOffsetX: number;
  frontOffsetY: number;
  backOffsetX: number;
  backOffsetY: number;
  layoutFormat: CardLayoutFormat;
  colorMode: ColorMode;
  aadhaarMasked: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frontBuf, setFrontBuf] = useState<HTMLCanvasElement | null>(null);
  const [backBuf, setBackBuf] = useState<HTMLCanvasElement | null>(null);

  useEffect(() => {
    return loadRotatedImageCanvas(frontFile, frontRotate, setFrontBuf);
  }, [frontFile, frontRotate]);

  useEffect(() => {
    if (!backFile || layoutFormat === 'single_top') {
      setBackBuf(null);
      return;
    }
    return loadRotatedImageCanvas(backFile, backRotate, setBackBuf);
  }, [backFile, backRotate, layoutFormat]);

  useEffect(() => {
    const out = canvasRef.current;
    const isSingle = layoutFormat === 'single_top';
    if (!out || !frontBuf || (!isSingle && !backBuf)) return;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    const dpr = 2;
    const a4W = 595;
    const a4H = 842;
    ctx.save();
    ctx.scale(dpr, dpr);

    const fsx = Math.max(0, Math.min(0.95, frontCrop.x)) * frontBuf.width;
    const fsy = Math.max(0, Math.min(0.95, frontCrop.y)) * frontBuf.height;
    const fsw = Math.max(10, Math.min(frontBuf.width - fsx, frontCrop.width * frontBuf.width));
    const fsh = Math.max(10, Math.min(frontBuf.height - fsy, frontCrop.height * frontBuf.height));

    const bsx = backBuf ? Math.max(0, Math.min(0.95, backCrop.x)) * backBuf.width : 0;
    const bsy = backBuf ? Math.max(0, Math.min(0.95, backCrop.y)) * backBuf.height : 0;
    const bsw = backBuf
      ? Math.max(10, Math.min(backBuf.width - bsx, backCrop.width * backBuf.width))
      : 1;
    const bsh = backBuf
      ? Math.max(10, Math.min(backBuf.height - bsy, backCrop.height * backBuf.height))
      : 1;

    const placement = computeCardSheetPlacement({
      a4W,
      a4H,
      frontW: fsw,
      frontH: fsh,
      backW: bsw,
      backH: bsh,
      opts: {
        layoutFormat,
        colorMode,
        aadhaarMasked,
        front: { offsetX: frontOffsetX, offsetY: frontOffsetY, crop: frontCrop },
        back: { offsetX: backOffsetX, offsetY: backOffsetY, crop: backCrop },
      },
      yTopDown: true,
    });

    // Clear A4 sheet to crisp white
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, a4W, a4H);

    // Draw cropped Front & (when present) Back card proportionally
    ctx.drawImage(
      frontBuf,
      fsx,
      fsy,
      fsw,
      fsh,
      placement.fx,
      placement.fy,
      placement.fw,
      placement.fh,
    );
    if (backBuf && placement.bw > 0 && placement.bh > 0) {
      ctx.drawImage(
        backBuf,
        bsx,
        bsy,
        bsw,
        bsh,
        placement.bx,
        placement.by,
        placement.bw,
        placement.bh,
      );
    }

    // Draw Aadhaar mask preview overlay when enabled
    if (aadhaarMasked) {
      const drawMask = (x: number, y: number, w: number, h: number) => {
        const rx = x + w * 0.28;
        const ry = y + h * 0.72;
        const rw = w * 0.30;
        const rh = h * 0.13;
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${Math.max(8, Math.round(rh * 0.55))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('XXXX XXXX', rx + rw / 2, ry + rh / 2);
      };
      drawMask(placement.fx, placement.fy, placement.fw, placement.fh);
      if (backBuf && placement.bw > 0 && placement.bh > 0) {
        drawMask(placement.bx, placement.by, placement.bw, placement.bh);
      }
    }

    // Draw subtle cut borders
    ctx.save();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      placement.fx - 3,
      placement.fy - 3,
      placement.fw + 6,
      placement.fh + 6,
    );
    if (backBuf && placement.bw > 0 && placement.bh > 0) {
      ctx.strokeRect(
        placement.bx - 3,
        placement.by - 3,
        placement.bw + 6,
        placement.bh + 6,
      );
    }

    // Draw dashed fold / cut guides
    ctx.setLineDash([6, 6]);
    for (const line of placement.guideLines) {
      ctx.beginPath();
      ctx.moveTo(line.x1, line.y1);
      ctx.lineTo(line.x2, line.y2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }, [
    frontBuf,
    backBuf,
    frontCrop,
    backCrop,
    frontOffsetX,
    frontOffsetY,
    backOffsetX,
    backOffsetY,
    layoutFormat,
    colorMode,
    aadhaarMasked,
  ]);

  if (!frontBuf || (layoutFormat !== 'single_top' && !backBuf)) {
    return (
      <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-500">
        Loading A4 live preview...
      </div>
    );
  }

  return (
    <div className="mt-2 flex justify-center rounded-xl border border-slate-200 bg-slate-100 p-4">
      <canvas
        ref={canvasRef}
        width={1190}
        height={1684}
        aria-label="Card A4 Sheet Preview"
        className="max-h-96 w-auto rounded border border-slate-300 bg-white shadow-sm"
        style={{ filter: colorMode === 'bw' ? 'grayscale(100%)' : 'none' }}
      />
    </div>
  );
}
