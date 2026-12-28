/**
 * A single compact instrument pill for the live Instruments strip docked to
 * the timeline footer (sand-vys.6).
 *
 * Every gauge family renders this shape when `compact` is passed: a quiet
 * label, a tabular-nums live readout, and the same accessible name as its full
 * bar-and-needle row. Clicking opens the instrument's card in the dossier.
 */
import './instruments.css';

export type GaugeTone = 'ahead' | 'behind' | 'ontime' | 'none';

export interface GaugePillProps {
  label: string;
  readout: string;
  tone?: GaugeTone | undefined;
  selected?: boolean | undefined;
  disabled?: boolean | undefined;
  ariaLabel: string;
  title?: string | undefined;
  onClick?: (() => void) | undefined;
}

export function GaugePill({
  label,
  readout,
  tone = 'none',
  selected = false,
  disabled = false,
  ariaLabel,
  title,
  onClick,
}: GaugePillProps) {
  return (
    <button
      type="button"
      className="gauge-pill"
      data-tone={tone}
      data-selected={selected || undefined}
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      title={title}
    >
      <span className="gauge-pill__label">{label}</span>
      <span className="gauge-pill__value">{readout}</span>
    </button>
  );
}
