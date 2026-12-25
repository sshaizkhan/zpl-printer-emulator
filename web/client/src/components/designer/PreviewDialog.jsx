import { useEffect, useState } from 'react';
import { Copy, Eye } from 'lucide-react';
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
      title="Label Preview"
      icon={Eye}
      size="lg"
      onClose={onClose}
      footer={
        <button onClick={onClose} className="btn-secondary">
          Close
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <div>
          <h3 className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Rendered</h3>
          <div className="panel flex min-h-[200px] items-center justify-center p-3 text-sm">
            {image && <img src={image} alt="Rendered label" className="max-w-full border border-gray-300" />}
            {error && <p className="text-red-500">{error}</p>}
            {!image && !error && <p className="text-gray-400">Generating preview...</p>}
          </div>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">ZPL Code</h3>
            <button onClick={() => copyText(zpl)} className="btn-ghost py-0 text-xs">
              <Copy size={12} /> Copy
            </button>
          </div>
          <textarea aria-label="ZPL Code" className="field h-[400px] font-mono text-xs" value={zpl} readOnly />
        </div>
      </div>
    </Modal>
  );
}
