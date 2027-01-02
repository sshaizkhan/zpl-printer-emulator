import { useEffect, useMemo, useState } from 'react';
import { hasOpenPlaces, parse, withPlaces } from '@core/designer/parse.mjs';
import { previewOfLabel } from '@core/designer/slots.mjs';
import { place } from '../../api';

/**
 * The fields of a label, with the places of those that go on where the last text ended (^FT without a coordinate). Only
 * the printer knows these. While it is asked (isPending), they are where they were before, or at 0,0.
 */
export function usePlaces({ printer, zpl, label, labelNumber, density, size, values, delimiters }) {
  const [placed, setPlaced] = useState(null);
  const [answered, setAnswered] = useState(null); // the question of the last answer, also of one that is an error
  const { width, height } = size;
  const sent = useMemo(
    () => (hasOpenPlaces(label) ? previewOfLabel(zpl, labelNumber, values, delimiters) : null),
    [zpl, label, labelNumber, values, delimiters]
  );
  const asked = sent === null ? null : [printer.id, density, width, height, sent].join();
  useEffect(() => {
    let isCurrent = true;
    if (sent === null) setPlaced(null);
    else {
      place(printer.id, sent, { width, height })
        .then(
          (complete) => isCurrent && setPlaced(parse(complete, { density }).at(-1)),
          () => isCurrent && setPlaced(null) // the canvas tells about ZPL that cannot be drawn
        )
        .then(() => isCurrent && setAnswered(asked));
    }
    return () => {
      isCurrent = false;
    };
  }, [asked]);
  const fields = useMemo(
    () => (placed && sent !== null ? withPlaces(label, placed) : label.fields),
    [label, placed, sent]
  );
  return { fields, isPending: asked !== answered && asked !== null };
}
