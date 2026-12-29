import { lengthsOf } from '@core/designer/parse.mjs';
import { previewOf } from '@core/designer/slots.mjs';
import { usePieces } from './usePieces';

const PLACEHOLDER_SIZE = 24; // dots, of a field that prints nothing

/** The fields with what the canvas needs: [{ field, box, piece, isEmpty, error, hollow }]. */
export function useItems({ printer, fields, size, values, delimiters, drawnFor }) {
  const pieces = usePieces(
    printer.id,
    printer.density,
    fields.map((field) => previewOf(field, values, delimiters)),
    fields,
    size,
    drawnFor
  );
  const items = fields.map((field, i) => {
    const { piece, dx, dy } = pieces[i];
    const error = piece?.error;
    const isDrawn = piece && !error;
    const box = isDrawn
      ? { x: piece.x + dx, y: piece.y + dy, width: piece.width, height: piece.height }
      : { x: field.x, y: field.y, width: PLACEHOLDER_SIZE, height: PLACEHOLDER_SIZE };
    const [first, second, third] = lengthsOf(field.tokens, 'GB');
    const thickness = { box: third || 1, circle: lengthsOf(field.tokens, 'GC')[1] || 1 }[field.kind];
    const isFilled = field.kind === 'box' && Math.min(first, second) <= 2 * thickness;
    return {
      field,
      box,
      piece: isDrawn ? piece : null,
      isEmpty: piece === null,
      error,
      hollow: thickness && !isFilled ? thickness : 0,
    };
  });
  // A value is seen in the format that it is for
  return items.map((item) =>
    item.field.valueOf === null ? item : { ...item, box: items[item.field.valueOf].box, isEmpty: false }
  );
}
