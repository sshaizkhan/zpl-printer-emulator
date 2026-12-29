import { AlertTriangle, CheckCircle, Code, Magnet, Maximize, Minus, Plus, RotateCw } from 'lucide-react';
import { create } from 'zustand';
import { useDesign } from '../../design';
import { limitZoom } from './Canvas';
import { IconButton } from './Inspector';
import { fromDots } from './units';

const ZOOM_STEP = 1.25;

// Apart from the designer, so that moving the pointer does not draw everything again
const usePointer = create(() => ({ point: null }));
export const showPoint = (point) => usePointer.setState({ point });

/**
 * Below the canvas: sizes, the label that is shown, and how it is shown. selected is the only selected item, if any.
 * shifts are the commands that move, turn or double the whole label, which the canvas leaves out.
 */
export default function StatusBar({ size, density, selected, labels, shifts, labelNumber, scale, problems }) {
  const { unit, snaps, showsZpl, toggle, select, showLabel, setZoom, rotate } = useDesign();
  const show = (dots) => fromDots(dots, unit, density);
  const zoomBy = (factor) => setZoom(limitZoom(scale * factor));
  const ProblemIcon = problems?.length ? AlertTriangle : CheckCircle;

  return (
    <div className="designer-status">
      <div className={`designer-status-text ${shifts.length ? 'w-full' : ''}`}>
        <span className="truncate tabular-nums">
          {selected?.piece
            ? `${show(selected.box.width)} x ${show(selected.box.height)} ${unit}`
            : `${show(size.width)} x ${show(size.height)} ${unit}, ${density} dots/mm`}
        </span>
        {shifts.length > 0 && (
          <span
            title="These move, turn, mirror or double the whole label when it is printed, and when you save it as PNG. The canvas stays upright."
            className="flex-none border-l border-line pl-2 text-warn"
          >
            Shown without {shifts.join(' ')}
          </span>
        )}
        <Pointer show={show} unit={unit} />
      </div>
      {labels.length > 1 && (
        <select
          aria-label="Label"
          value={labelNumber}
          onChange={({ target }) => {
            showLabel(Number(target.value));
            select([]);
          }}
          className="rounded bg-sunken px-1.5 py-1 text-ink"
        >
          {labels.map((_, i) => (
            <option key={i} value={i}>
              Label {i + 1} of {labels.length}
            </option>
          ))}
        </select>
      )}
      <div className="ml-auto flex items-center">
        <IconButton icon={Magnet} label="Snap to other elements" aria-pressed={snaps} onClick={() => toggle('snaps')} />
        <IconButton icon={RotateCw} label="Turn the view" onClick={rotate} />
        <IconButton icon={Minus} label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)} />
        <button
          onClick={() => setZoom(1)}
          title="Show one pixel for each dot"
          className="w-11 text-center tabular-nums hover:text-ink"
        >
          {Math.round(scale * 100)}%
        </button>
        <IconButton icon={Plus} label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)} />
        <IconButton icon={Maximize} label="Show the whole label" onClick={() => setZoom(null)} />
        <button
          onClick={() => toggle('showsZpl')}
          aria-pressed={showsZpl}
          className="btn designer-zpl-button ml-1 h-7 px-2 text-xs"
          title="Show the ZPL"
        >
          <Code size={15} /> ZPL
          {problems && (
            <ProblemIcon
              size={14}
              className={problems.length ? 'text-warn' : 'text-ok'}
              aria-label={`${problems.length} problems`}
            />
          )}
        </button>
      </div>
    </div>
  );
}

function Pointer({ show, unit }) {
  const point = usePointer((state) => state.point);
  if (!point) return null;
  return (
    <span aria-label="Pointer" className="hidden flex-none border-l border-line pl-2 tabular-nums sm:inline">
      {unit !== 'dots' && `${show(point.x)}, ${show(point.y)} ${unit} = `}
      dot {point.x}, {point.y}
    </span>
  );
}
