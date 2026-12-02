import React from 'react';

interface TeleKinLogoProps {
  className?: string;
}

/**
 * Provisional TeleKin Robotics TK Monogram (Kinetic Spectrum v2.0).
 * Minimal geometric T + K mark using white (#F1F5F9) and Signal Teal / Electric Blue gradient.
 * Documented as provisional in branding.md pending explicit final logo approval.
 */
export const TeleKinLogo: React.FC<TeleKinLogoProps> = ({ className = 'h-9 w-9' }) => (
  <svg
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-label="TeleKin Logo"
  >
    <defs>
      <linearGradient id="telekin-tk-grad" x1="22" y1="8" x2="42" y2="40" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3284FF" />
        <stop offset="55%" stopColor="#0EA5E9" />
        <stop offset="100%" stopColor="#00C9B7" />
      </linearGradient>
    </defs>
    {/* Geometric T (crisp white) */}
    <path
      d="M5 10H25.5V15.4H18.2V38H12.4V15.4H5V10Z"
      fill="#F1F5F9"
    />
    {/* Geometric K (Electric Blue -> Signal Teal) */}
    <path
      d="M27.2 10H33V21.2L41.2 10H45L36.2 22.1L45.6 38H38.6L31.4 26L27.2 31.2V38H27.2V10Z"
      fill="url(#telekin-tk-grad)"
    />
  </svg>
);
