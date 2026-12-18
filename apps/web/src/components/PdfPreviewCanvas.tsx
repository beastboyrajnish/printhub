'use client';

import React, { useEffect, useState } from 'react';
import { RotateCw, ArrowLeft, ArrowRight } from 'lucide-react';

interface PageThumb {
  pageNumber: number;
  dataUrl: string;
}

export function PdfPreviewCanvas({
  file,
  rotations,
  pageOrder,
  onRotatePage,
  onMovePage,
  selectedPages,
  colorMode,
}: {
  file: File;
  rotations: Record<number, number>;
  pageOrder: number[];
  onRotatePage: (pageNumber: number) => void;
  onMovePage: (index: number, dir: -1 | 1) => void;
  selectedPages: string;
  colorMode: 'bw' | 'color';
}) {
  const [thumbs, setThumbs] = useState<PageThumb[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function renderPages() {
      setLoading(true);
      setError(null);
      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

        const arrayBuf = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
        const maxPreview = Math.min(pdf.numPages, 12);
        const generated: PageThumb[] = [];

        for (let p = 1; p <= maxPreview; p++) {
          const page = await pdf.getPage(p);
          const viewport = page.getViewport({ scale: 0.45 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport }).promise;
            generated.push({
              pageNumber: p,
              dataUrl: canvas.toDataURL('image/jpeg', 0.8),
            });
          }
        }
        if (!cancelled) {
          setThumbs(generated);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not render PDF preview in browser.',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    renderPages();
    return () => {
      cancelled = true;
    };
  }, [file]);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
        Rendering PDF pages with PDF.js...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        Preview unavailable in browser ({error}). Server-side PDF inspection & printing will still process your document safely.
      </div>
    );
  }

  const orderedThumbs =
    pageOrder.length > 0
      ? pageOrder
          .map((pn) => thumbs.find((t) => t.pageNumber === pn))
          .filter((t): t is PageThumb => Boolean(t))
      : thumbs;

  const activeSet = new Set<number>();
  if (selectedPages.trim().toLowerCase() === 'all' || !selectedPages.trim()) {
    thumbs.forEach((t) => activeSet.add(t.pageNumber));
  } else {
    for (const part of selectedPages.split(',')) {
      const tr = part.trim();
      if (tr.includes('-')) {
        const [a, b] = tr.split('-').map(Number);
        for (let i = a; i <= b; i++) activeSet.add(i);
      } else {
        const n = Number(tr);
        if (n) activeSet.add(n);
      }
    }
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {orderedThumbs.map((thumb, idx) => {
        const rot = rotations[thumb.pageNumber] || 0;
        const included = activeSet.has(thumb.pageNumber);
        return (
          <div
            key={thumb.pageNumber}
            className={`flex flex-col rounded-lg border p-2 transition ${
              included
                ? 'border-blue-300 bg-white shadow-sm'
                : 'border-slate-200 bg-slate-100 opacity-50'
            }`}
          >
            <div className="relative flex h-36 items-center justify-center overflow-hidden rounded bg-slate-50">
              <img
                src={thumb.dataUrl}
                alt={`Page ${thumb.pageNumber}`}
                className="max-h-32 max-w-full object-contain transition-transform"
                style={{
                  transform: `rotate(${rot}deg)`,
                  filter: colorMode === 'bw' ? 'grayscale(100%)' : 'none',
                }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-1 text-xs">
              <span className="font-semibold text-slate-700">
                P.{thumb.pageNumber}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onMovePage(idx, -1)}
                  disabled={idx === 0}
                  title="Move earlier"
                  className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                >
                  <ArrowLeft className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onMovePage(idx, 1)}
                  disabled={idx === orderedThumbs.length - 1}
                  title="Move later"
                  className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                >
                  <ArrowRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onRotatePage(thumb.pageNumber)}
                  title="Rotate 90°"
                  className="rounded border border-slate-200 p-1 text-blue-600 hover:bg-blue-50"
                >
                  <RotateCw className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
