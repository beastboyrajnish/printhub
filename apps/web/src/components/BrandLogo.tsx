import React from 'react';

export function BrandLogo({
  size = 'md',
  subtitle,
}: {
  size?: 'sm' | 'md' | 'lg';
  subtitle?: string;
}) {
  const iconSize = size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-10 w-10' : 'h-8 w-8';
  const textSize =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-xl' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5">
      <div
        className={`${iconSize} flex items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5"
          aria-hidden="true"
        >
          <polyline points="6 9 6 2 18 2 18 9" />
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
          <rect x="6" y="14" width="12" height="8" rx="1" />
        </svg>
      </div>
      <div className="leading-tight">
        <span className={`${textSize} font-bold tracking-tight text-slate-900`}>
          Printt<span className="text-blue-600">Hub</span>
        </span>
        {subtitle && (
          <p className="text-xs font-medium text-slate-500">{subtitle}</p>
        )}
      </div>
    </div>
  );
}
