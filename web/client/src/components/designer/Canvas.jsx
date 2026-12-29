import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { hit, snap, unionOf } from '@core/designer/geometry.mjs';
import { withGroups } from '@core/designer/groups.mjs';
import { handlesOf, stretchOf } from '@core/designer/properties.mjs';
import { useDesign } from '../../design';
import { paint } from './drawing';
import Ruler, { RULER_SIZE } from './Ruler';

const MARGIN = 36; // pixels around the label
const SNAP_DISTANCE = 6;
const ZOOM = { min: 0.1, max: 8 };
const HANDLES = { e: 'designer-handle-e', s: 'designer-handle-s', se: 'designer-handle-se' };
// Upright, and on a label that is turned by 90 degrees
const CURSORS = {
  e: ['ew-resize', 'ns-resize'],
  s: ['ns-resize', 'ew-resize'],
  se: ['nwse-resize', 'nesw-resize'],
};
export const DRAG_TYPE = 'application/x-label-element';

export const limitZoom = (scale) => Math.min(ZOOM.max, Math.max(ZOOM.min, scale));

/**
 * The label, with each field as the printer draws it.
 * items: [{ field, box, piece, isEmpty, error, hollow }]. onMove gets { moving, dx, dy }, with indexes and dots.
 * onResize gets { index, handle, drawn } when a handle is taken, and returns what is called with { dx, dy } from there.
 * For an image, which is only drawn anew after the drag, that resolves to whether it has changed.
 * onPoint gets the dot under the pointer, or null.
 *
 * A gesture belongs to the pointer that started it and to the label as it is then: any other change of the ZPL ends
 * it. Give this component a key for the label that is shown, so that no gesture goes on in another one.
 */
export default function Canvas({ size, density, items, onMove, onResize, onDrop, onEdit, onScale, onPoint }) {
  const { zpl, selection, select, unit, zoom, setZoom, snaps, rotation } = useDesign();
  const viewport = useRef(null);
  const paper = useRef(null);
  const [room, setRoom] = useState(null);
  const [drag, showDrag] = useState(null);
  // The pointer can move and be released before React draws again, so its events need the latest state
  const latestDrag = useRef(null);
  const setDrag = (next) => {
    latestDrag.current = next;
    showDrag(next);
  };
  // An image that was resized, until the printer has drawn it: { index, piece, stretch }
  const [stretched, setStretched] = useState(null);
  const isOld = stretched && items[stretched.index]?.piece !== stretched.piece;
  useEffect(() => {
    if (isOld) setStretched(null);
  }, [isOld]);

  useLayoutEffect(() => {
    const measure = () => setRoom({ width: viewport.current.clientWidth, height: viewport.current.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.current);
    measure();
    return () => observer.disconnect();
  }, []);

  const free = (total) => Math.max(total - RULER_SIZE - 2 * MARGIN, 40);
  // Turned by a quarter, the label is as wide as it is high
  const isTurned = rotation % 2 === 1;
  const [across, down] = isTurned ? [size.height, size.width] : [size.width, size.height];
  const fit = room ? Math.min(free(room.width) / across, free(room.height) / down, 3) : 1;
  const scale = zoom ?? limitZoom(fit);
  const [width, height] = [across * scale, down * scale];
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
    const [right, below] = [(event.clientX - x) / scale, (event.clientY - y) / scale];
    return [
      { x: right, y: below },
      { x: below, y: size.height - right },
      { x: size.width - right, y: size.height - below },
      { x: size.width - below, y: right },
    ][rotation];
  };
  const selected = selection.filter((index) => items[index]);
  const fields = items.map(({ field }) => field);

  // Those that can be clicked. The values for a stored format are drawn with it.
  const onCanvas = items.filter(({ field }) => field.valueOf === null);

  const startDrag = (event) => {
    if (event.button !== 0) return;
    if (latestDrag.current && latestDrag.current.pointer !== event.pointerId) return; // another finger
    document.activeElement?.blur(); // a size that was typed is applied before another element is selected
    const start = pointOf(event);
    // By what stays, because a handle can go away while it is dragged
    event.currentTarget.setPointerCapture(event.pointerId);
    const gesture = { pointer: event.pointerId, zpl, start };
    const { handle } = event.target.dataset;
    if (handle) {
      const [index] = selected;
      const taken = { index, handle, drawn: items[index].box };
      setDrag({ ...gesture, type: 'resize', ...taken, resize: onResize(taken) });
      return;
    }
    const target = hit(onCanvas, start, scale);
    if (!target) {
      setDrag({ ...gesture, type: 'area', end: start, kept: event.shiftKey ? selected : [] });
      if (!event.shiftKey) select([]);
      return;
    }
    const { index } = target.field;
    const together = withGroups(fields, [index]);
    let next = selected;
    if (event.shiftKey)
      next = selected.includes(index)
        ? selected.filter((other) => !together.includes(other))
        : [...new Set([...selected, ...together])];
    else if (!selected.includes(index)) next = together;
    select(next);
    const moving = next.filter((other) => !fields[other].isFixed);
    if (moving.includes(index)) setDrag({ ...gesture, type: 'move', moving, dx: 0, dy: 0, guides: [] });
  };

  // The gesture of a pointer, or null
  const dragOf = ({ pointerId }) => {
    const drag = latestDrag.current;
    if (drag?.pointer !== pointerId) return null;
    if (drag.zpl === useDesign.getState().zpl) return drag;
    setDrag(null);
    return null;
  };

  const followPointer = (event) => {
    if (latestDrag.current && latestDrag.current.pointer !== event.pointerId) return;
    const { x, y } = pointOf(event);
    onPoint(x >= 0 && y >= 0 && x < size.width && y < size.height ? { x: Math.floor(x), y: Math.floor(y) } : null);
    continueDrag(event);
  };
  const continueDrag = (event) => {
    const drag = dragOf(event);
    if (!drag) return;
    const point = pointOf(event);
    const [dx, dy] = [point.x - drag.start.x, point.y - drag.start.y];
    if (drag.type === 'resize' && items[drag.index]?.field.kind === 'image') {
      const by = { dx, dy };
      setDrag({ ...drag, by, stretch: stretchOf(items[drag.index].field, drag.handle, { ...by, drawn: drag.drawn }) });
    } else if (drag.type === 'resize') {
      drag.resize({ dx: Math.round(dx), dy: Math.round(dy) });
      drag.zpl = useDesign.getState().zpl; // its own change
    } else if (drag.type === 'area') {
      const box = unionOf([drag.start, point].map(({ x, y }) => ({ x, y, width: 0, height: 0 })));
      const isInside = ({ box: other }) =>
        other.x < box.x + box.width &&
        other.x + other.width > box.x &&
        other.y < box.y + box.height &&
        other.y + other.height > box.y;
      const inside = withGroups(
        fields,
        onCanvas.filter(isInside).map(({ field }) => field.index)
      );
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

  const finishDrag = (event) => {
    const drag = dragOf(event);
    if (!drag) return;
    setDrag(null);
    if (drag.stretch) resizeImage(drag);
    if (drag.type === 'move' && (drag.dx || drag.dy)) onMove(drag);
  };
  const cancelDrag = ({ pointerId }) => {
    if (latestDrag.current?.pointer === pointerId) setDrag(null);
  };

  const resizeImage = async (drag) => {
    const { index, stretch, by, resize } = drag;
    setStretched({ index, stretch, piece: items[index].piece });
    if (!(await resize(by))) setStretched(null);
  };

  // An element was clicked twice: only it is selected, also in a group
  const editElement = (event) => {
    const target = hit(onCanvas, pointOf(event), scale);
    if (!target) return;
    flushSync(() => select([target.field.index])); // what is typed next must find the input
    onEdit(target.field);
  };

  const drop = (event) => {
    const element = event.dataTransfer.getData(DRAG_TYPE);
    if (!element) return;
    event.preventDefault();
    const { x, y } = pointOf(event);
    onDrop(element, { x: Math.max(Math.round(x), 0), y: Math.max(Math.round(y), 0) });
  };

  const isMoving = (index) => drag?.type === 'move' && drag.moving.includes(index);
  const placed = ({ box, field }) => {
    const [across, down] = [drag, !isOld && stretched].find((image) => image?.stretch && image.index === field.index)
      ?.stretch ?? [1, 1];
    return {
      left: (box.x + (isMoving(field.index) ? drag.dx : 0)) * scale,
      top: (box.y + (isMoving(field.index) ? drag.dy : 0)) * scale,
      width: box.width * across * scale,
      height: box.height * down * scale,
    };
  };
  // The frame around a group that is selected as a whole
  const groups = [...new Set(selected.map((index) => fields[index].group).filter(Boolean))]
    .map((group) => ({ group, members: items.filter(({ field }) => field.group === group) }))
    .filter(({ members }) => members.every(({ field }) => selected.includes(field.index)))
    .map(({ group, members }) => ({
      group,
      item: { field: members[0].field, box: unionOf(members.map(({ box }) => box)) },
    }));
  const marked = selected.length > 0 && unionOf(selected.map((index) => items[index].box));
  if (marked && isMoving(selected[0])) Object.assign(marked, { x: marked.x + drag.dx, y: marked.y + drag.dy });
  const ruler = { scale, unit, density };
  const alongX = { length: size.width, mark: marked && [marked.x, marked.x + marked.width] };
  const alongY = { length: size.height, mark: marked && [marked.y, marked.y + marked.height] };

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
            {...(isTurned ? alongY : alongX)}
            reversed={rotation === 1 || rotation === 2}
            offset={left}
            total={area.width}
          />
        </div>
        <div className="sticky left-0 z-20 overflow-hidden border-r border-line">
          <Ruler
            {...ruler}
            vertical
            {...(isTurned ? alongX : alongY)}
            reversed={rotation === 2 || rotation === 3}
            offset={top}
            total={area.height}
          />
        </div>

        <div
          role="application"
          aria-label="Label"
          tabIndex={0}
          className="relative touch-none select-none outline-none"
          onPointerDown={startDrag}
          onPointerMove={followPointer}
          onPointerLeave={() => onPoint(null)}
          onPointerUp={finishDrag}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={(event) => event.target === event.currentTarget && cancelDrag(event)}
          style={{ cursor: drag?.type === 'resize' ? CURSORS[drag.handle][rotation % 2] : undefined }}
          onDoubleClick={editElement}
          onDragOver={(event) => event.dataTransfer.types.includes(DRAG_TYPE) && event.preventDefault()}
          onDrop={drop}
        >
          <div
            ref={paper}
            className="absolute rounded-[3px] shadow-xl"
            style={{
              // It turns around its center
              left: left + (width - size.width * scale) / 2,
              top: top + (height - size.height * scale) / 2,
              width: size.width * scale,
              height: size.height * scale,
              transform: rotation ? `rotate(${rotation * 90}deg)` : undefined,
            }}
          >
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
                        style={{ cursor: CURSORS[handle][rotation % 2] }}
                        className={`designer-handle ${HANDLES[handle]}`}
                      />
                    ))}
                </div>
              );
            })}

            {groups.map(({ group, item }) => (
              <div
                key={group}
                data-group={group}
                style={placed(item)}
                className="pointer-events-none absolute -m-1.5 box-content rounded-sm border border-dashed border-[#4c5fd0] p-[5px]"
              />
            ))}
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
    paint(ref.current, piece, isLight);
  }, [piece, isLight]);

  if (!piece) return null;
  return <canvas ref={ref} className={`absolute ${field.isReversed ? 'mix-blend-difference' : ''}`} style={style} />;
}
