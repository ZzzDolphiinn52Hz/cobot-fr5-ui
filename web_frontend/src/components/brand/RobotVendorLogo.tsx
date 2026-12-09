import React, { useId } from 'react';
import { TeleKinLogo } from './TeleKinLogo';

interface RobotVendorLogoProps {
  profileId: string;
  vendor: string;
  size?: 'md' | 'lg' | 'card';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<RobotVendorLogoProps['size']>, string> = {
  md: 'h-12 w-20',
  lg: 'h-14 w-24',
  card: 'h-16 w-32',
};

/**
 * Self-contained offline SVG brand logos for all supported robotics platforms.
 * Rendered at generous scale without cramped inner boxes for instant brand recognition.
 */
export const RobotVendorLogo: React.FC<RobotVendorLogoProps> = ({
  profileId,
  vendor,
  size = 'card',
  className = '',
}) => {
  const uid = useId();
  const frGradId = `logo-fr-grad-${uid}`;
  const tmGradId = `logo-tm-grad-${uid}`;

  const renderMark = () => {
    switch (profileId) {
      /* FAIRINO — bold geometric FR emblem + Kinetic cyan-blue accent */
      case 'fairino-fr':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id={frGradId} x1="12" y1="6" x2="84" y2="44" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#00C9B7" />
                <stop offset="100%" stopColor="#2563EB" />
              </linearGradient>
            </defs>
            <path d="M14 8H46L41 16H24V22H39L35 29.5H24V41H14V8Z" fill="#F8FAFC" />
            <path
              d="M49 8H70C77.5 8 82 12.2 82 18.6C82 23.7 78.9 27.4 73.7 28.6L82.5 41H71.2L63.5 29.3H58.2V41H49V8ZM58.2 15.6V22.4H68.2C71 22.4 72.7 21.1 72.7 19C72.7 16.9 71 15.6 68.2 15.6H58.2Z"
              fill={`url(#${frGradId})`}
            />
            <rect x="14" y="44.5" width="68" height="3" rx="1.5" fill={`url(#${frGradId})`} />
          </svg>
        );

      /* ROS 2 — iconic 3x3 nine-dot ROS matrix + bold 2 */
      case 'ros2-generic':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            {[12, 26, 40].map((cy, row) =>
              [16, 30, 44].map((cx, col) => (
                <circle
                  key={`${row}-${col}`}
                  cx={cx}
                  cy={cy}
                  r="4.5"
                  fill={row === 1 && col === 1 ? '#38BDF8' : '#F1F5F9'}
                />
              )),
            )}
            <path
              d="M58 19.5C58 13.8 62.6 10 69.2 10C75.7 10 80 13.4 80 18.8C80 23.2 77.6 26 72.7 29.5L66.3 34.1H80.6V40.8H57.4V35L67.6 27.3C71.1 24.6 72.6 22.7 72.6 19.9C72.6 17.5 71 16.1 68.7 16.1C66.2 16.1 64.7 17.6 64.7 20.3H58V19.5Z"
              fill="#38BDF8"
            />
          </svg>
        );

      /* Universal Robots — iconic UR sky-blue joint cap emblem */
      case 'universal-robots':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <circle cx="48" cy="26" r="23.5" fill="#56A0D3" />
            <circle cx="48" cy="26" r="20.2" stroke="#E0F2FE" strokeWidth="1.4" strokeOpacity="0.65" />
            <path
              d="M31.5 16.5H37V28.3C37 30.8 38.5 32.3 40.9 32.3C43.3 32.3 44.8 30.8 44.8 28.3V16.5H50.3V28.7C50.3 34 46.7 37.2 40.9 37.2C35.1 37.2 31.5 34 31.5 28.7V16.5Z"
              fill="#FFFFFF"
            />
            <path
              d="M53.5 16.5H62.3C66.8 16.5 69.6 19 69.6 22.9C69.6 25.8 68 27.9 65.2 28.7L70.1 36.8H64.1L59.9 29.4H58.9V36.8H53.5V16.5ZM58.9 21V25.5H61.9C63.5 25.5 64.4 24.6 64.4 23.2C64.4 21.8 63.5 21 61.9 21H58.9Z"
              fill="#FFFFFF"
            />
          </svg>
        );

      /* KUKA — signature KUKA Orange (#FF5800) bold wordmark plate */
      case 'kuka-robotics':
        return (
          <svg viewBox="0 0 104 52" className="h-full w-full" fill="none" aria-hidden="true">
            <rect x="4" y="8" width="96" height="36" rx="6" fill="#FF5800" />
            <text
              x="52"
              y="33.5"
              textAnchor="middle"
              fill="#0B1117"
              fontFamily="'Space Grotesk', Inter, system-ui, sans-serif"
              fontWeight="900"
              fontSize="23"
              letterSpacing="2"
            >
              KUKA
            </text>
          </svg>
        );

      /* ABB — iconic ABB Red (#FF000F) segmented geometric letters */
      case 'abb-robotics':
        return (
          <svg viewBox="0 0 104 52" className="h-full w-full" fill="none" aria-hidden="true">
            {/* A */}
            <path d="M18.5 9L7 43H15.5L17.8 35.6H21.2V28.4H20L22.6 19.6V9H18.5Z" fill="#FF000F" />
            <path d="M24.6 9V19.6L27.2 28.4H24.6V35.6H29.4L31.7 43H40.2L28.7 9H24.6Z" fill="#FF000F" />
            <rect x="6" y="25" width="35" height="2.4" fill="#091827" />
            {/* First B */}
            <path d="M44.5 9H54.5V25H44.5V9ZM56.8 9H62.8C67.6 9 70.6 11.9 70.6 16.3C70.6 20.5 67.8 23.6 63.8 24.7H56.8V9ZM44.5 27.4H54.5V43H44.5V27.4ZM56.8 27.4H64.6C69.2 28.1 72 31.2 72 35.4C72 40.2 68.4 43 63.2 43H56.8V27.4Z" fill="#FF000F" />
            {/* Second B */}
            <path d="M75.5 9H85.5V25H75.5V9ZM87.8 9H93.8C98.6 9 101.6 11.9 101.6 16.3C101.6 20.5 98.8 23.6 94.8 24.7H87.8V9ZM75.5 27.4H85.5V43H75.5V27.4ZM87.8 27.4H95.6C100.2 28.1 103 31.2 103 35.4C103 40.2 99.4 43 94.2 43H87.8V27.4Z" fill="#FF000F" />
          </svg>
        );

      /* FANUC — iconic FANUC Yellow (#FFD100) plate with bold Red (#E60012) wordmark */
      case 'fanuc-crx':
        return (
          <svg viewBox="0 0 104 52" className="h-full w-full" fill="none" aria-hidden="true">
            <rect x="4" y="8" width="96" height="36" rx="6" fill="#FFD100" />
            <text
              x="52"
              y="33.2"
              textAnchor="middle"
              fill="#E60012"
              fontFamily="'Space Grotesk', Inter, system-ui, sans-serif"
              fontWeight="900"
              fontSize="21.5"
              letterSpacing="1.4"
            >
              FANUC
            </text>
          </svg>
        );

      /* Doosan Robotics — iconic 3 slanted corporate blocks */
      case 'doosan-robotics':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <polygon points="14,41 28,11 45,11 31,41" fill="#005EB8" />
            <polygon points="35,41 49,11 66,11 52,41" fill="#009CDE" />
            <polygon points="56,41 70,11 87,11 73,41" fill="#78BE20" />
          </svg>
        );

      /* Dobot — rounded futuristic cyan-blue D-ring + optical node */
      case 'dobot-robotics':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <path
              d="M15 9H41C53.6 9 62.5 16.4 62.5 26C62.5 35.6 53.6 43 41 43H15V9ZM26 17.5V34.5H40.2C47 34.5 51.2 31.1 51.2 26C51.2 20.9 47 17.5 40.2 17.5H26Z"
              fill="#0EA5E9"
            />
            <circle cx="38.5" cy="26" r="5" fill="#22D3EE" />
            <circle cx="74.5" cy="26" r="7.5" stroke="#38BDF8" strokeWidth="4.6" />
          </svg>
        );

      /* Techman Robot — signature TM mark + vision landmark dot */
      case 'techman-robot':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id={tmGradId} x1="12" y1="10" x2="84" y2="42" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#A855F7" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
            </defs>
            <path d="M10 11H38V18.6H28V41H20V18.6H10V11Z" fill="#F8FAFC" />
            <path d="M43 11H51.4L59.5 26.8L67.6 11H76V41H68.2V24.8L60.8 38.8H58.2L50.8 24.8V41H43V11Z" fill={`url(#${tmGradId})`} />
            <circle cx="83.5" cy="15.5" r="4.8" fill="#C084FC" />
            <circle cx="83.5" cy="15.5" r="1.8" fill="#091827" />
          </svg>
        );

      /* Franka Robotics — minimalist German precision white emblem */
      case 'franka-robotics':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <rect x="16" y="6" width="64" height="40" rx="8" fill="#F8FAFC" />
            <path d="M33 14H62V20.5H40.8V24.4H56.5V30.4H40.8V39H33V14Z" fill="#091827" />
            <circle cx="62" cy="36" r="3.4" fill="#091827" />
          </svg>
        );

      /* UFACTORY xArm — clean U + teal X geometric mark */
      case 'ufactory-xarm':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <path
              d="M14 10H23.5V28.5C23.5 32.9 26.1 35.3 30.3 35.3C34.5 35.3 37.1 32.9 37.1 28.5V10H46.6V29.2C46.6 38.3 40.1 43.8 30.3 43.8C20.5 43.8 14 38.3 14 29.2V10Z"
              fill="#F1F5F9"
            />
            <path d="M54 12H63.5L68.5 20.5L73.5 12H82.8L73.5 26.5L83.4 42H73.8L68.5 33L63.2 42H53.6L63.5 26.5L54 12Z" fill="#14B8A6" />
          </svg>
        );

      /* Yaskawa Motoman — iconic Yaskawa Royal Blue (#005BAC) plate */
      case 'yaskawa-motoman':
        return (
          <svg viewBox="0 0 104 52" className="h-full w-full" fill="none" aria-hidden="true">
            <rect x="4" y="8" width="96" height="36" rx="6" fill="#005BAC" />
            <text
              x="52"
              y="32.2"
              textAnchor="middle"
              fill="#FFFFFF"
              fontFamily="'Space Grotesk', Inter, system-ui, sans-serif"
              fontWeight="800"
              fontStyle="italic"
              fontSize="16.5"
              letterSpacing="0.8"
            >
              YASKAWA
            </text>
          </svg>
        );

      /* Kinova Robotics — angular white + cyan K chevron */
      case 'kinova-gen3':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <rect x="18" y="9" width="10" height="34" rx="2" fill="#F8FAFC" />
            <polygon points="32,26 52.5,9 65.5,9 45,26 66,43 53,43" fill="#00A9E0" />
            <polygon points="69,18 80,26 69,34" fill="#38BDF8" />
          </svg>
        );

      /* AUBO Robotics — stylized A + emerald core */
      case 'aubo-robotics':
        return (
          <svg viewBox="0 0 96 52" className="h-full w-full" fill="none" aria-hidden="true">
            <path d="M25 42L43 9H51.5L69.5 42H59.2L47.3 19.6L35.4 42H25Z" fill="#F8FAFC" />
            <path d="M36.5 31.2C42.8 27.6 51.4 27.6 58 31.2L54.8 36.8C49.8 34.2 44.5 34.2 39.5 36.8L36.5 31.2Z" fill="#34D399" />
            <circle cx="47.3" cy="24.5" r="3.4" fill="#34D399" />
          </svg>
        );

      /* TeleKin Virtual — official TeleKin logo */
      case 'telekin-mock':
        return <TeleKinLogo className="h-full w-full" />;

      default:
        return <TeleKinLogo className="h-full w-full" />;
    }
  };

  return (
    <div
      role="img"
      aria-label={`${vendor} logo`}
      data-vendor-logo={profileId}
      className={`flex shrink-0 items-center justify-center ${SIZE_CLASSES[size]} ${className}`}
    >
      {renderMark()}
    </div>
  );
};
