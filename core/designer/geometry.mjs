/** Snapping and aligning on the canvas of the designer. Boxes are { x, y, width, height } in dots. */

export function unionOf(boxes) {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

// The start, center and end of a box on one axis
const linesOf = (box, start, size) => [box[start], box[start] + box[size] / 2, box[start] + box[size]];

function snapAxis(box, others, distance, start, size) {
  let best = null;
  for (const other of others) {
    for (const line of linesOf(other, start, size)) {
      for (const own of linesOf(box, start, size)) {
        const delta = line - own;
        if (Math.abs(delta) <= distance && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, line };
      }
    }
  }
  return best;
}

/**
 * Snap a box that is dragged to the edges and centers of others, when it is not further away than distance.
 * Returns how much further it moves, and the lines to show: { dx, dy, guides: [{ axis, at }] }.
 */
export function snap(box, others, distance) {
  const horizontal = snapAxis(box, others, distance, 'x', 'width');
  const vertical = snapAxis(box, others, distance, 'y', 'height');
  return {
    dx: horizontal?.delta ?? 0,
    dy: vertical?.delta ?? 0,
    guides: [horizontal && { axis: 'x', at: horizontal.line }, vertical && { axis: 'y', at: vertical.line }].filter(
      Boolean
    ),
  };
}

const SIDES = {
  left: ['x', 'width', 0],
  center: ['x', 'width', 0.5],
  right: ['x', 'width', 1],
  top: ['y', 'height', 0],
  middle: ['y', 'height', 0.5],
  bottom: ['y', 'height', 1],
};

/** How far each box moves to align with the others, or with the label if there is only one: [{ dx, dy }]. */
export function align(boxes, side, label) {
  const [start, size, part] = SIDES[side];
  const area = boxes.length > 1 ? unionOf(boxes) : label;
  return boxes.map((box) => {
    const delta = area[start] + area[size] * part - (box[start] + box[size] * part);
    return start === 'x' ? { dx: delta, dy: 0 } : { dx: 0, dy: delta };
  });
}

/** How far each box moves so that the gaps between them are the same. axis is x or y. */
export function distribute(boxes, axis) {
  const size = axis === 'x' ? 'width' : 'height';
  const order = boxes.map((box, index) => ({ box, index })).sort((a, b) => a.box[axis] - b.box[axis]);
  const area = unionOf(boxes);
  const gap = (area[size] - boxes.reduce((sum, box) => sum + box[size], 0)) / (boxes.length - 1);
  const moves = [];
  let next = area[axis];
  for (const { box, index } of order) {
    const delta = next - box[axis];
    moves[index] = axis === 'x' ? { dx: delta, dy: 0 } : { dx: 0, dy: delta };
    next += box[size] + gap;
  }
  return moves;
}

const EDGE = 5; // screen pixels around a line that still hit it

/**
 * The topmost item at a point, or undefined. Items are { box, hollow }, where hollow is the width of the line
 * of a shape that can be clicked through. scale is the number of pixels per dot.
 */
export function hit(items, { x, y }, scale) {
  const slack = EDGE / scale;
  const contains = (box, by) =>
    x >= box.x - by && x <= box.x + box.width + by && y >= box.y - by && y <= box.y + box.height + by;
  return items.findLast(
    ({ box, hollow }) =>
      contains(box, box.width * scale < 10 || box.height * scale < 10 ? slack : 0) &&
      !(hollow && contains(box, -hollow - slack))
  );
}
