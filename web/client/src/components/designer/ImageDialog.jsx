import { useEffect, useRef, useState } from 'react';
import { rememberPicture, toDots as toBlack, toGraphicField } from '@core/designer/image.mjs';
import { useStore } from '../../store';
import { Checkbox, Field } from '../ui/fields';
import Modal from '../ui/Modal';
import { Buttons, LengthInput } from './Inspector';

const MAX_KEPT = 1600; // dots in a row of the picture that is kept to resize the image
const MODES = [
  [true, 'Photo'],
  [false, 'Logo or drawing'],
];

// The gray values of a picture in this width, on white
function readGray(picture, width) {
  const height = Math.max(Math.round((picture.height / picture.width) * width), 1);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++)
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  return { gray, height };
}

/** Turns a picture into dots. onAdd gets the ^GF command. */
export default function ImageDialog({ file, density, maxWidth, onAdd, onClose }) {
  const notify = useStore((state) => state.notify);
  const [picture, setPicture] = useState(null);
  const [width, setWidth] = useState(0);
  const [dither, setDither] = useState(true);
  const [brightness, setBrightness] = useState(0);
  const [invert, setInvert] = useState(false);
  const preview = useRef(null);
  const result = useRef(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      // An SVG can have no size of its own
      const size = { width: image.naturalWidth || 300, height: image.naturalHeight || 300 };
      setWidth(Math.min(size.width, Math.round(maxWidth * 0.6)));
      setPicture(Object.assign(image, size));
    };
    image.onerror = () => {
      notify(`${file.name} is not a picture that this browser can read`, 'error');
      onClose();
    };
    image.src = url;
    return () => {
      image.onload = image.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (!picture) return;
    const { gray, height } = readGray(picture, width);
    const dots = toBlack(gray, width, { dither, brightness, invert });
    result.current = { dots, width, height };
    const canvas = Object.assign(preview.current, { width, height });
    const context = canvas.getContext('2d');
    const image = context.createImageData(width, height);
    new Uint32Array(image.data.buffer).set(Array.from(dots, (dot) => (dot ? 0xff000000 : 0xffffffff)));
    context.putImageData(image, 0, 0);
  }, [picture, width, dither, brightness, invert]);

  const add = () => {
    const { dots, width, height } = result.current;
    const command = toGraphicField(dots, width);
    const columns = Math.min(picture.width, MAX_KEPT);
    const { gray, height: rows } = readGray(picture, columns);
    rememberPicture(command, { gray, columns, rows, width, height, dither, brightness, invert });
    onAdd(command);
  };

  return (
    <Modal
      title="Add an image"
      onClose={onClose}
      onSubmit={add}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancel
          </button>
          <button disabled={!picture} className="btn btn-primary">
            Add to the label
          </button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[1fr_220px]">
        <div className="flex h-72 items-center justify-center overflow-hidden rounded-lg bg-stage p-4">
          <canvas ref={preview} width={1} height={1} className="max-h-full max-w-full bg-white shadow" />
        </div>
        <div className="flex flex-col gap-4">
          <Buttons options={MODES} value={dither} onChange={setDither} />
          <Field label="Width">
            <LengthInput
              value={width}
              density={density}
              min={8}
              onChange={(dots) => setWidth(Math.min(dots, maxWidth))}
            />
          </Field>
          <Field label="Brightness">
            <input
              type="range"
              min={-100}
              max={100}
              value={brightness}
              onChange={({ target }) => setBrightness(Number(target.value))}
              className="w-full accent-[rgb(var(--button))]"
            />
          </Field>
          <Checkbox checked={invert} onChange={setInvert}>
            Swap black and white
          </Checkbox>
          <p className="text-xs leading-relaxed text-muted">
            Printers only print black dots, so grays become patterns.
          </p>
        </div>
      </div>
    </Modal>
  );
}
