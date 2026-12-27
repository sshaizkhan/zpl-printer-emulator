import { dotsPer } from './units';

export const RULER_SIZE = 22; // pixels
const STEPS = {
  mm: [1, 2, 5, 10, 20, 50, 100],
  in: [0.1, 0.25, 0.5, 1, 2, 5],
  dots: [10, 20, 50, 100, 200, 500, 1000],
};
const LABEL_SPACE = 46; // pixels between numbers
const PARTS = 5;

/**
 * A ruler along the label. offset is where the label starts, and length its size in dots.
 * mark: the start and end of the selection. reversed counts from the other end, for a turned label.
 */
export default function Ruler({ vertical, offset, length, total, scale, unit, density, mark, reversed }) {
  const perUnit = dotsPer(unit, density) * scale;
  const step = STEPS[unit].find((value) => value * perUnit >= LABEL_SPACE) ?? STEPS[unit].at(-1);
  const place = (dots) => offset + (reversed ? length - dots : dots) * scale;
  const range = mark && { at: Math.min(...mark.map(place)), size: (mark[1] - mark[0]) * scale };
  const count = Math.floor((length * scale) / ((step / PARTS) * perUnit) + 0.001);
  const at = (value) => (vertical ? { y1: value, y2: value } : { x1: value, x2: value });
  const across = (from) => (vertical ? { x1: from, x2: RULER_SIZE } : { y1: from, y2: RULER_SIZE });
  const size = vertical ? { width: RULER_SIZE, height: total } : { width: total, height: RULER_SIZE };

  return (
    <svg {...size} aria-hidden="true" className="block bg-surface text-muted">
      {mark && (
        <rect
          className="fill-accent/20"
          {...(vertical
            ? { x: 0, width: RULER_SIZE, y: range.at, height: range.size }
            : { y: 0, height: RULER_SIZE, x: range.at, width: range.size })}
        />
      )}
      {Array.from({ length: count + 1 }, (_, i) => {
        const position = Math.round(place((i * step * perUnit) / PARTS / scale)) + 0.5;
        const isNumbered = i % PARTS === 0;
        return (
          <g key={i}>
            <line {...at(position)} {...across(isNumbered ? 12 : 17)} stroke="currentColor" strokeOpacity="0.6" />
            {isNumbered && (
              <text
                fontSize="9"
                fill="currentColor"
                {...(vertical
                  ? { transform: `translate(9 ${position + 3}) rotate(-90)`, textAnchor: 'end' }
                  : { x: position + 3, y: 9 })}
              >
                {Number(((i / PARTS) * step).toFixed(2))}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
