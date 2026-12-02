import React from 'react';

interface TeleKinLogoProps {
  className?: string;
}

/**
 * Provisional TeleKin Robotics TK Monogram (Kinetic Spectrum v2.0).
 * Minimal geometric T + K mark using white (#F1F5F9) and Signal Teal / Electric Blue gradient.
 * Documented as provisional in branding.md pending explicit final logo approval.
 */
export const TeleKinLogo: React.FC<TeleKinLogoProps> = ({ className = 'h-11 w-11' }) => (
  <svg
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`drop-shadow-[0_0_10px_rgba(0,201,183,0.32)] ${className}`}
    aria-label="TeleKin Logo"
  >
    <defs>
      <linearGradient id="telekin-tk-grad" x1="22" y1="6" x2="44" y2="42" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3284FF" />
        <stop offset="48%" stopColor="#0EA5E9" />
        <stop offset="100%" stopColor="#00C9B7" />
      </linearGradient>
    </defs>
    {/* Geometric T (crisp white, bold weight) */}
    <path
      d="M3 8H25.5V14.2H17.6V40H11V14.2H3V8Z"
      fill="#F1F5F9"
    />
    {/* Geometric K (Electric Blue -> Signal Teal, bold weight) */}
    <path
      d="M27 8H33.5V20.5L42.2 8H46.5L37.1 21.6L47 40H39.4L31.7 26.2L27 32V40H27V8Z"
      fill="url(#telekin-tk-grad)"
    />
  </svg>
);
