import { useEffect, useRef, useState } from 'react';
import { draw } from '../../api';

const MAX_CACHED = 1000; // more only when that many are on the canvas
// A large label appears bit by bit, but all elements on the canvas are updated each time
const AT_ONCE = 6;
const STEPS = 20;
const MAX_AT_ONCE = 100; // so that the server can answer others in between

/**
 * What the printer draws for each field: { piece, dx, dy, error }, with the printed part of the label and how far
 * it has to be moved. While a changed field is drawn, this is what was there before, moved along with the field.
 * piece is null when nothing is printed, and undefined when that is not known yet.
 * drawnFor is { opened, files }: numbers that change with the design, and with the files that the printer has stored.
 */
export function usePieces(printerId, density, zpls, fields, { width, height }, { opened, files }) {
  const cache = useRef(new Map());
  const shown = useRef({ opened, items: [] }); // of the same design
  const busy = useRef(false);
  const [, setVersion] = useState(0);
  const prefix = `${printerId} ${files} ${density} ${width}x${height} `;

  // One request at a time. After it, the effect runs again for what has changed meanwhile.
  useEffect(() => {
    if (busy.current) return;
    const all = [...new Set(zpls.filter((zpl) => !cache.current.has(prefix + zpl)))];
    const missing = all.slice(0, Math.min(Math.max(AT_ONCE, Math.ceil(zpls.length / STEPS)), MAX_AT_ONCE));
    if (!missing.length) return;
    busy.current = true;
    draw(printerId, missing, { width, height })
      .catch((err) => missing.map(() => ({ error: err.message })))
      .then((pieces) => {
        busy.current = false;
        if (cache.current.size > MAX_CACHED) {
          const isShown = new Set(zpls.map((zpl) => prefix + zpl));
          for (const key of cache.current.keys()) if (!isShown.has(key)) cache.current.delete(key);
        }
        missing.forEach((zpl, i) => cache.current.set(prefix + zpl, pieces[i]));
        setVersion((version) => version + 1);
      });
  });

  const result = fields.map(({ x, y }, i) => {
    const piece = cache.current.get(prefix + zpls[i]);
    if (piece !== undefined) return { piece, x, y, dx: 0, dy: 0 };
    const before = shown.current.opened === opened && shown.current.items[i];
    return before ? { ...before, dx: x - before.x, dy: y - before.y } : { x, y, dx: 0, dy: 0 };
  });
  useEffect(() => {
    shown.current = { opened, items: result.map((item) => (item.piece === undefined ? null : item)) };
  });
  return result;
}
