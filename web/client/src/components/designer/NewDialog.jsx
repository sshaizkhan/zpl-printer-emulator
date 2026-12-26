import { useEffect, useState } from 'react';
import { FileUp } from 'lucide-react';
import { fillIn, parse } from '@core/designer/parse.mjs';
import { renderPreview } from '../../api';
import Modal from '../ui/Modal';
import { fromTemplate, TEMPLATES } from './templates';

/** Start with a template, an empty label or a file. onOpen gets the design. */
export default function NewDialog({ printer, density, size, onOpen, onOpenFile, onClose }) {
  return (
    <Modal
      title="New label"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onOpenFile} className="btn mr-auto">
            <FileUp size={16} /> Open a ZPL file
          </button>
          <button type="button" onClick={onClose} className="btn">
            Cancel
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {TEMPLATES.map((template) => (
          <Template
            key={template.id}
            label={template.label}
            design={fromTemplate(template, density, size)}
            printer={printer}
            onOpen={onOpen}
          />
        ))}
      </div>
    </Modal>
  );
}

function Template({ label, design, printer, onOpen }) {
  const { zpl, values } = design;
  const [image, setImage] = useState(null);
  const { density } = printer;
  const [{ width, length, fields }] = parse(zpl);
  const isEmpty = !fields.length;

  useEffect(() => {
    if (isEmpty) return undefined;
    let isCurrent = true;
    const inches = (dots) => dots / (parseInt(density, 10) * 25.4);
    renderPreview(fillIn(zpl, values), { density, width: inches(width), height: inches(length), unit: '1' }).then(
      (url) => isCurrent && setImage(url),
      () => {} // it can be opened without a picture
    );
    return () => {
      isCurrent = false;
    };
  }, [zpl, density]);

  return (
    <button
      type="button"
      onClick={() => onOpen(design)}
      className="group rounded-xl border border-line p-2 text-left transition-colors hover:border-accent"
    >
      <span className="flex h-32 items-center justify-center rounded-lg bg-stage p-3">
        {image && <img src={image} alt="" className="max-h-full max-w-full shadow" />}
        {isEmpty && (
          <span
            className="h-full rounded-sm bg-white shadow"
            style={{ aspectRatio: `${width}/${length}`, maxWidth: '100%' }}
          />
        )}
      </span>
      <span className="mt-2 block px-1 font-medium group-hover:text-accent">{label}</span>
    </button>
  );
}
