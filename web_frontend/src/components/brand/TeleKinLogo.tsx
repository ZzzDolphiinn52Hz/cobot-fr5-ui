import React from 'react';

interface TeleKinLogoProps {
  className?: string;
}

/**
 * TeleKin Brand Emblem — Precision Teal (#0D9488), Obsidian (#0F172A), Electric Cyan (#06B6D4).
 * Geometric hexagon framing a stylized 2-segment collaborative robotic arm.
 */
export const TeleKinLogo: React.FC<TeleKinLogoProps> = ({ className = 'h-9 w-9' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-label="TeleKin Logo"
  >
    {/* Left & Top Obsidian Hexagon Frame */}
    <path
      d="M32 4.5L55 17.8V26.5M32 4.5L9 17.8V46.2L21.5 53.4"
      stroke="#0F172A"
      strokeWidth="4.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Right & Bottom-Right Electric Cyan Hexagon Accent */}
    <path
      d="M55 31.5V46.2L32 59.5L26.5 56.3"
      stroke="#06B6D4"
      strokeWidth="4.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Cobot Base Pedestal */}
    <path
      d="M20 50.5V40.5C20 37.5 22.4 35.2 25.4 35.2H27.8"
      stroke="#0F172A"
      strokeWidth="4.4"
      strokeLinecap="round"
    />
    <rect x="20.5" y="42.5" width="9.5" height="12" rx="3" fill="#0D9488" />
    {/* Lower Arm Link */}
    <path
      d="M25.5 42L41.5 31.5"
      stroke="#0D9488"
      strokeWidth="6.2"
      strokeLinecap="round"
    />
    {/* Upper Arm Link */}
    <path
      d="M41.5 31.5L31.5 20.5"
      stroke="#0F766E"
      strokeWidth="5.4"
      strokeLinecap="round"
    />
    {/* End-effector / Gripper Tip */}
    <path
      d="M27.5 23.8L24.5 20.2M31.8 16.8L28.8 13.5"
      stroke="#06B6D4"
      strokeWidth="3.2"
      strokeLinecap="round"
    />
    {/* Rotary Joints */}
    <circle cx="25.5" cy="42.5" r="4.2" fill="#0F172A" stroke="#FFFFFF" strokeWidth="1.6" />
    <circle cx="41.5" cy="31.5" r="4.6" fill="#06B6D4" stroke="#0F172A" strokeWidth="1.8" />
    <circle cx="41.5" cy="31.5" r="1.6" fill="#FFFFFF" />
    <circle cx="31.5" cy="20.5" r="3.2" fill="#0D9488" stroke="#FFFFFF" strokeWidth="1.4" />
  </svg>
);
