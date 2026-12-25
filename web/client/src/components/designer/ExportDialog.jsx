import { Copy, Download } from 'lucide-react';
import { copyText } from '../../clipboard';
import Modal from '../ui/Modal';

export default function ExportDialog({ template, onClose }) {
  const json = JSON.stringify(template, null, 2);

  return (
    <Modal
      title="Export Template"
      icon={Download}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn-secondary">
            Close
          </button>
          <button onClick={() => copyText(json)} className="btn-primary">
            <Copy size={14} /> Copy to Clipboard
          </button>
        </>
      }
    >
      <textarea aria-label="Template JSON" className="field h-[350px] font-mono text-xs" value={json} readOnly />
    </Modal>
  );
}
