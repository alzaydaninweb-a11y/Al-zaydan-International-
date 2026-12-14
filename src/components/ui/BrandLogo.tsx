import React from 'react';

interface BrandLogoProps {
  /** 'dark' for light backgrounds (navy), 'light' for dark backgrounds (white). */
  variant?: 'dark' | 'light';
  /** 'sm' for mobile header, 'md' for desktop navbar, 'lg' for footer. */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES = {
  sm: {
    mark: 'h-4',
    title: 'text-[11px] tracking-[0.12em]',
    sub: 'text-[5.5px] tracking-[0.1em]',
    gap: 'mt-0.5',
  },
  md: {
    mark: 'h-[19px]',
    title: 'text-[13px] tracking-[0.14em]',
    sub: 'text-[6.5px] tracking-[0.12em]',
    gap: 'mt-[3px]',
  },
  lg: {
    mark: 'h-6',
    title: 'text-[16px] tracking-[0.14em]',
    sub: 'text-[8px] tracking-[0.14em]',
    gap: 'mt-1',
  },
} as const;

/** Crisp stacked brand logo matching the official Al Zaydan International FZE mark. */
export default function BrandLogo({
  variant = 'dark',
  size = 'md',
  className = '',
}: BrandLogoProps) {
  const s = SIZE_CLASSES[size];
  const isLight = variant === 'light';

  return (
    <div
      className={`inline-flex flex-col items-center select-none shrink-0 ${
        isLight ? 'text-white' : 'text-[#082b4d]'
      } ${className}`}
    >
      <img
        src="/logo-mark.png"
        alt="Al Zaydan International FZE"
        className={`${s.mark} w-auto object-contain ${isLight ? 'brightness-0 invert' : ''}`}
      />
      <span className={`font-black uppercase leading-none whitespace-nowrap ${s.title} ${s.gap}`}>
        AL ZAYDAN
      </span>
      <div className="w-full flex items-center gap-1.5 mt-[2px]">
        <span className={`flex-1 h-px ${isLight ? 'bg-white/55' : 'bg-[#082b4d]/55'}`} />
        <span className={`font-bold uppercase leading-none whitespace-nowrap ${s.sub}`}>
          INTERNATIONAL FZE
        </span>
        <span className={`flex-1 h-px ${isLight ? 'bg-white/55' : 'bg-[#082b4d]/55'}`} />
      </div>
    </div>
  );
}
