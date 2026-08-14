/**
 * Neloq Logo Component
 *
 * The Triad — three equal-sized nodes in an inverted triangle (one top, two bottom).
 * Represents agent orchestration: connected intelligence working in concert.
 *
 * Colors: Warm Charcoal palette (no gradient)
 * - Charcoal: #292524
 * - Ink: #1C1917
 */

interface NeloqLogoProps {
  className?: string;
  /** Show "neloq" wordmark next to the mark */
  showText?: boolean;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /**
   * Color variant based on background context:
   * - "dark" = charcoal mark + ink text (for light backgrounds) — DEFAULT
   * - "white" = white mark + white text (for dark backgrounds)
   */
  variant?: 'dark' | 'white';
}

const sizeMap = {
  sm: { icon: 20, text: 'text-sm', gap: 'gap-1.5' },
  md: { icon: 28, text: 'text-lg', gap: 'gap-2' },
  lg: { icon: 36, text: 'text-2xl', gap: 'gap-2.5' },
};

/**
 * The Triad logomark
 */
function LogoMark({ size, variant }: { size: number; variant: NeloqLogoProps['variant'] }) {
  // Warm Charcoal colors
  const fill = variant === 'white' ? '#FFFFFF' : '#292524'; // Charcoal

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      {/* Node 1 — top center */}
      <circle cx="16" cy="8" r="5.5" fill={fill} />
      {/* Node 2 — bottom left */}
      <circle cx="8" cy="24" r="5.5" fill={fill} />
      {/* Node 3 — bottom right */}
      <circle cx="24" cy="24" r="5.5" fill={fill} />
    </svg>
  );
}

export function NeloqLogo({
  className,
  showText = true,
  size = 'md',
  variant = 'dark',
}: NeloqLogoProps) {
  const { icon, text, gap } = sizeMap[size];

  // Text color based on variant (Ink for dark, white for white)
  const textColor = variant === 'white' ? 'text-white' : 'text-[#1C1917]';

  return (
    <div className={`flex items-center ${gap} ${className ?? ''}`}>
      <LogoMark size={icon} variant={variant} />

      {showText && (
        <span className={`${text} font-bold tracking-[-0.04em] ${textColor}`}>neloq</span>
      )}
    </div>
  );
}
