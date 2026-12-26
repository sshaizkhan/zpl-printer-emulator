import { Copy } from 'lucide-react';
import { copyText } from '../../clipboard';
import Modal from '../ui/Modal';

export default function ExportDialog({ template, onClose }) {
  const json = JSON.stringify(template, null, 2);

  return (
    <Modal
      title="Export template"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn">
            Close
          </button>
          <button onClick={() => copyText(json)} className="btn btn-primary">
            <Copy size={16} /> Copy
          </button>
        </>
      }
    >
      <textarea aria-label="Template JSON" className="field h-80" value={json} readOnly />
    </Modal>
  );
}
