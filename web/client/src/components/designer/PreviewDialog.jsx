import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { renderPreview } from '../../api';
import { copyText } from '../../clipboard';
import Modal from '../ui/Modal';

export default function PreviewDialog({ zpl, settings, onClose }) {
  const { density, width, height, unit } = settings;
  const [{ image, error }, setResult] = useState({});

  useEffect(() => {
    let current = true;
    const show = (result) => current && setResult(result);
    renderPreview(zpl, { density, width, height, unit }).then(
      (url) => show({ image: url }),
      (err) => show({ error: err.message })
    );
    return () => {
      current = false;
    };
  }, [zpl, density, width, height, unit]);

  return (
    <Modal
      title="Preview"
      size="lg"
      onClose={onClose}
      footer={
        <button onClick={onClose} className="btn">
          Close
        </button>
      }
    >
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <h3 className="mb-2 flex h-9 items-center font-medium">Rendered</h3>
          <div className="flex h-[420px] items-center justify-center rounded-lg bg-stage p-4">
            {image && <img src={image} alt="Rendered label" className="max-h-full max-w-full shadow-lg" />}
            {error && <p className="text-bad">{error}</p>}
            {!image && !error && <p className="text-muted">Rendering...</p>}
          </div>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-medium">ZPL</h3>
            <button onClick={() => copyText(zpl)} className="btn">
              <Copy size={16} /> Copy
            </button>
          </div>
          <textarea aria-label="ZPL of the label" className="field h-[420px]" value={zpl} readOnly />
        </div>
      </div>
    </Modal>
  );
}
