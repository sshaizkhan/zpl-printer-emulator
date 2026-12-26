import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hit, snap, unionOf } from '@core/designer/geometry.mjs';
import { handlesOf } from '@core/designer/properties.mjs';
import { useDesign } from '../../design';
import Ruler, { RULER_SIZE } from './Ruler';

const MARGIN = 36; // pixels around the label
const SNAP_DISTANCE = 6;
const ZOOM = { min: 0.1, max: 8 };
const HANDLES = {
  e: 'designer-handle-e cursor-ew-resize',
  s: 'designer-handle-s cursor-ns-resize',
  se: 'designer-handle-se cursor-nwse-resize',
};
export const DRAG_TYPE = 'application/x-label-element';

export const limitZoom = (scale) => Math.min(ZOOM.max, Math.max(ZOOM.min, scale));

/**
 * The label, with each field as the printer draws it.
 * items: [{ field, box, piece, isEmpty, error, hollow }]. onMove, onResize and onDrop get distances in dots.
 */
export default function Canvas({ size, density, items, onMove, onResize, onResized, onDrop, onEdit, onScale }) {
  const { selection, select, unit, zoom, setZoom, snaps } = useDesign();
  const viewport = useRef(null);
  const paper = useRef(null);
  const [room, setRoom] = useState(null);
  const [drag, setDrag] = useState(null);

  useLayoutEffect(() => {
    const measure = () => setRoom({ width: viewport.current.clientWidth, height: viewport.current.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.current);
    measure();
    return () => observer.disconnect();
  }, []);

  const free = (total) => Math.max(total - RULER_SIZE - 2 * MARGIN, 40);
  const fit = room ? Math.min(free(room.width) / size.width, free(room.height) / size.height, 3) : 1;
  const scale = zoom ?? limitZoom(fit);
  const [width, height] = [size.width * scale, size.height * scale];
  const area = {
    width: Math.max(width + 2 * MARGIN, (room?.width ?? 0) - RULER_SIZE),
    height: Math.max(height + 2 * MARGIN, (room?.height ?? 0) - RULER_SIZE),
  };
  const left = Math.round((area.width - width) / 2);
  const top = Math.round((area.height - height) / 2);
  useEffect(() => onScale(scale), [scale, onScale]);

  // React cannot prevent the browser's own zoom
  useEffect(() => {
    const element = viewport.current;
    const zoomWithWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom(limitZoom(scale * Math.exp(-event.deltaY / 300)));
    };
    element.addEventListener('wheel', zoomWithWheel, { passive: false });
    return () => element.removeEventListener('wheel', zoomWithWheel);
  });

  const pointOf = (event) => {
    const { left: x, top: y } = paper.current.getBoundingClientRect();
    return { x: (event.clientX - x) / scale, y: (event.clientY - y) / scale };
  };
  const selected = selection.filter((index) => items[index]);

  const startDrag = (event, handle = null) => {
    if (event.button !== 0) return;
    const start = pointOf(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (handle) {
      event.stopPropagation();
      const [index] = selected;
      setDrag({ type: 'resize', handle, index, start, drawn: items[index].box });
      return;
    }
    const target = hit(items, start, scale);
    if (!target) {
      setDrag({ type: 'area', start, end: start, kept: event.shiftKey ? selected : [] });
      if (!event.shiftKey) select([]);
      return;
    }
    const { index } = target.field;
    let next = selected;
    if (event.shiftKey)
      next = selected.includes(index) ? selected.filter((other) => other !== index) : [...selected, index];
    else if (!selected.includes(index)) next = [index];
    select(next);
    if (next.includes(index)) setDrag({ type: 'move', start, moving: next, dx: 0, dy: 0, guides: [] });
  };

  const continueDrag = (event) => {
    if (!drag) return;
    const point = pointOf(event);
    const [dx, dy] = [point.x - drag.start.x, point.y - drag.start.y];
    if (drag.type === 'resize') {
      onResize(drag, { dx: Math.round(dx), dy: Math.round(dy) });
    } else if (drag.type === 'area') {
      const box = unionOf([drag.start, point].map(({ x, y }) => ({ x, y, width: 0, height: 0 })));
      const isInside = ({ box: other }) =>
        other.x < box.x + box.width &&
        other.x + other.width > box.x &&
        other.y < box.y + box.height &&
        other.y + other.height > box.y;
      const inside = items.filter(isInside).map(({ field }) => field.index);
      select([...new Set([...drag.kept, ...inside])]);
      setDrag({ ...drag, end: point });
    } else {
      // A click that shakes a little does not move anything
      if (!drag.moved && Math.hypot(dx, dy) * scale < 3) return;
      const box = unionOf(drag.moving.map((index) => items[index].box));
      const others = items.filter(({ field }) => !drag.moving.includes(field.index)).map((item) => item.box);
      const paperBox = { x: 0, y: 0, ...size };
      const moved = { ...box, x: box.x + dx, y: box.y + dy };
      const snapped =
        snaps && !event.altKey
          ? snap(moved, [paperBox, ...others], SNAP_DISTANCE / scale)
          : { dx: 0, dy: 0, guides: [] };
      setDrag({
        ...drag,
        moved: true,
        dx: Math.round(dx + snapped.dx),
        dy: Math.round(dy + snapped.dy),
        guides: snapped.guides,
      });
    }
  };

  const stopDrag = () => {
    if (drag?.type === 'move' && (drag.dx || drag.dy)) onMove(drag);
    if (drag?.type === 'resize') onResized();
    setDrag(null);
  };

  const drop = (event) => {
    const element = event.dataTransfer.getData(DRAG_TYPE);
    if (!element) return;
    event.preventDefault();
    const { x, y } = pointOf(event);
    onDrop(element, { x: Math.max(Math.round(x), 0), y: Math.max(Math.round(y), 0) });
  };

  const isMoving = (index) => drag?.type === 'move' && drag.moving.includes(index);
  const placed = ({ box, field }) => ({
    left: (box.x + (isMoving(field.index) ? drag.dx : 0)) * scale,
    top: (box.y + (isMoving(field.index) ? drag.dy : 0)) * scale,
    width: box.width * scale,
    height: box.height * scale,
  });
  const marked = selected.length > 0 && unionOf(selected.map((index) => items[index].box));
  if (marked && isMoving(selected[0])) Object.assign(marked, { x: marked.x + drag.dx, y: marked.y + drag.dy });
  const ruler = { scale, unit, density };

  return (
    <div ref={viewport} className="designer-viewport min-h-0 min-w-0 flex-1 overflow-auto">
      <div
        className="grid w-fit"
        style={{
          gridTemplateColumns: `${RULER_SIZE}px ${area.width}px`,
          gridTemplateRows: `${RULER_SIZE}px ${area.height}px`,
        }}
      >
        <div className="sticky left-0 top-0 z-30 border-b border-r border-line bg-surface" />
        <div className="sticky top-0 z-20 overflow-hidden border-b border-line">
          <Ruler
            {...ruler}
            offset={left}
            length={size.width}
            total={area.width}
            mark={marked && [marked.x, marked.x + marked.width]}
          />
        </div>
        <div className="sticky left-0 z-20 overflow-hidden border-r border-line">
          <Ruler
            {...ruler}
            vertical
            offset={top}
            length={size.height}
            total={area.height}
            mark={marked && [marked.y, marked.y + marked.height]}
          />
        </div>

        <div
          role="application"
          aria-label="Label"
          tabIndex={0}
          className="relative touch-none select-none outline-none"
          onPointerDown={startDrag}
          onPointerMove={continueDrag}
          onPointerUp={stopDrag}
          onPointerCancel={() => setDrag(null)}
          onDoubleClick={(event) => hit(items, pointOf(event), scale) && onEdit()}
          onDragOver={(event) => event.dataTransfer.types.includes(DRAG_TYPE) && event.preventDefault()}
          onDrop={drop}
        >
          <div ref={paper} className="absolute rounded-[3px] shadow-xl" style={{ left, top, width, height }}>
            {/* Reversed fields invert what is below them, and nothing outside the label */}
            <div className="absolute inset-0 isolate overflow-hidden rounded-[3px] bg-white">
              {items.map((item) => (
                <Drawing key={item.field.index} {...item} style={placed(item)} />
              ))}
            </div>

            {items.map((item) => {
              const { index } = item.field;
              const isSelected = selected.includes(index);
              if (!isSelected && !item.isEmpty && !item.error) return null;
              return (
                <div
                  key={index}
                  style={placed(item)}
                  title={item.error}
                  className={`pointer-events-none absolute -m-px box-content border ${
                    isSelected
                      ? 'border-[#4c5fd0]'
                      : `border-dashed ${item.error ? 'border-[#c4242b]' : 'border-[#8b93a1]'}`
                  }`}
                >
                  {isSelected &&
                    selected.length === 1 &&
                    drag?.type !== 'move' &&
                    handlesOf(item.field).map((handle) => (
                      <span
                        key={handle}
                        data-handle={handle}
                        onPointerDown={(event) => startDrag(event, handle)}
                        onPointerMove={continueDrag}
                        onPointerUp={(event) => {
                          event.stopPropagation();
                          stopDrag();
                        }}
                        className={`designer-handle ${HANDLES[handle]}`}
                      />
                    ))}
                </div>
              );
            })}

            {drag?.guides?.map(({ axis, at }) => (
              <div
                key={axis}
                className="pointer-events-none absolute bg-[#e0218a]"
                style={
                  axis === 'x'
                    ? { left: at * scale, top: -12, bottom: -12, width: 1 }
                    : { top: at * scale, left: -12, right: -12, height: 1 }
                }
              />
            ))}
            {drag?.type === 'area' && <Area {...drag} scale={scale} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Area({ start, end, scale }) {
  const { x, y, width, height } = unionOf([start, end].map((point) => ({ ...point, width: 0, height: 0 })));
  return (
    <div
      className="pointer-events-none absolute border border-[#4c5fd0] bg-[#4c5fd0]/10"
      style={{ left: x * scale, top: y * scale, width: width * scale, height: height * scale }}
    />
  );
}

/** What the printer draws for one field, in white where it prints white or inverts what is there. */
function Drawing({ piece, field, style }) {
  const ref = useRef(null);
  const isLight = field.isWhite || field.isReversed;

  useLayoutEffect(() => {
    if (!piece) return;
    const { width, height, bits } = piece;
    const canvas = ref.current;
    Object.assign(canvas, { width, height });
    const context = canvas.getContext('2d');
    const image = context.createImageData(width, height);
    const pixels = new Uint32Array(image.data.buffer);
    const bytes = atob(bits);
    const row = Math.ceil(width / 8);
    const color = isLight ? 0xffffffff : 0xff000000;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if ((bytes.charCodeAt(y * row + (x >> 3)) >> (7 - (x & 7))) & 1) pixels[y * width + x] = color;
      }
    }
    context.putImageData(image, 0, 0);
  }, [piece, isLight]);

  if (!piece) return null;
  return <canvas ref={ref} className={`absolute ${field.isReversed ? 'mix-blend-difference' : ''}`} style={style} />;
}
