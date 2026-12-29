import { forwardRef, useImperativeHandle, useRef } from 'react';

// In pixels, seen from the front left
const RADIUS = 72; // of a full roll
const CORE = 24;
const TILT = 0.3; // how wide a circle looks
const MIDDLE = 80;
const FRONT = 40; // where the near end of the roll is, and the far one
const BACK = 92;

// The edge of the wound paper, as a spiral from the core to the outside
const SPIRAL = Array.from({ length: 361 }, (_, i) => {
  const angle = (i / 360) * 6 * 2 * Math.PI;
  const radius = CORE + ((RADIUS - CORE) * i) / 360;
  return `${(radius * Math.cos(angle)).toFixed(1)} ${(radius * Math.sin(angle)).toFixed(1)}`;
}).join(' ');

/** How large the roll still is, from 0 to 1. Each label takes the same area of its side. */
function scaleOf(share) {
  const core = (CORE / RADIUS) ** 2;
  return Math.sqrt(core + (1 - core) * share);
}

/**
 * The roll of labels beside the printer. size and left: its labels when it is full, and now. left is null for an
 * infinite one. The ref has turn(pixels), for paper that comes out of the printer.
 */
const LabelRoll = forwardRef(function LabelRoll({ size, left }, ref) {
  const rotorRef = useRef(null);
  const angle = useRef(0);
  const infinite = left === null || left === undefined;
  const hasPaper = infinite || left > 0;
  const scale = scaleOf(infinite ? 1 : Math.min(Math.max(left, 0) / (size || 1), 1));

  useImperativeHandle(
    ref,
    () => ({
      turn: (pixels) => {
        angle.current = (angle.current + (pixels / (RADIUS * scale)) * (180 / Math.PI)) % 360;
        rotorRef.current.setAttribute('transform', `rotate(${angle.current.toFixed(2)})`);
      },
    }),
    [scale]
  );

  const text = infinite ? 'Infinite roll' : hasPaper ? `${left} of ${size} labels left` : 'The roll is empty';
  const paper = { className: 'roll-paper', style: { transform: `scale(${scale})` } };

  return (
    <svg role="img" aria-label={text} viewBox="0 0 120 160" className="roll">
      <title>{text}</title>
      <defs>
        <linearGradient id="roll-side" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#d9dce1" />
          <stop offset="0.3" stopColor="#fff" />
          <stop offset="1" stopColor="#a9afb9" />
        </linearGradient>
      </defs>

      {/* The holder at the printer */}
      <ellipse cx={BACK} cy={MIDDLE} rx={(RADIUS + 4) * TILT} ry={RADIUS + 4} fill="#2b2f34" stroke="#454b53" />
      <g transform={`translate(${BACK} ${MIDDLE})`}>
        <ellipse rx={CORE * TILT} ry={CORE} fill="#a57c4c" />
        <rect x={FRONT - BACK} y={-CORE} width={BACK - FRONT} height={2 * CORE} fill="#a57c4c" />
        {hasPaper && (
          <g fill="url(#roll-side)">
            <ellipse {...paper} rx={RADIUS * TILT} ry={RADIUS} />
            <rect
              className="roll-paper"
              style={{ transform: `scaleY(${scale})` }}
              x={FRONT - BACK}
              y={-RADIUS}
              width={BACK - FRONT}
              height={2 * RADIUS}
            />
          </g>
        )}
      </g>

      <g transform={`translate(${FRONT} ${MIDDLE}) scale(${TILT} 1)`}>
        <g ref={rotorRef} data-testid="rotor">
          {hasPaper && (
            <g {...paper}>
              <circle r={RADIUS} fill="#fff" stroke="#b4bac3" vectorEffect="non-scaling-stroke" />
              <polyline points={SPIRAL} fill="none" stroke="#c3c8d0" vectorEffect="non-scaling-stroke" />
            </g>
          )}
          <circle r={CORE} fill="#c79a62" />
          <circle r={CORE - 6} fill="#1b1e22" />
          {[0, 120, 240].map((turned) => (
            <rect
              key={turned}
              x="-3"
              y={6 - CORE}
              width="6"
              height="14"
              fill="#5b626c"
              transform={`rotate(${turned})`}
            />
          ))}
        </g>
      </g>
      <rect x="8" y={MIDDLE - 4} width={FRONT - 8} height="8" rx="4" fill="#5b626c" />
    </svg>
  );
});

export default LabelRoll;
