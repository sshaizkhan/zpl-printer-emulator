import { useState } from 'react';
import { Upload } from 'lucide-react';
import { importTemplate } from '@core/designer/template.mjs';
import { attempt } from '../../store';
import Modal from '../ui/Modal';

export default function ImportDialog({ onImport, onClose }) {
  const [json, setJson] = useState('');

  return (
    <Modal
      title="Import Template"
      icon={Upload}
      onClose={onClose}
      onSubmit={() => attempt(() => onImport(importTemplate(json)), 'Template not imported')}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary">
            Close
          </button>
          <button disabled={!json.trim()} className="btn-primary">
            Import
          </button>
        </>
      }
    >
      <textarea
        aria-label="Template JSON"
        className="field h-[350px] font-mono text-xs"
        value={json}
        onChange={(event) => setJson(event.target.value)}
        placeholder="Paste template JSON here..."
        spellCheck={false}
      />
    </Modal>
  );
}
