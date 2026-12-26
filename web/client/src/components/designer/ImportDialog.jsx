import { useState } from 'react';
import { importTemplate } from '@core/designer/template.mjs';
import { attempt } from '../../store';
import Modal from '../ui/Modal';

export default function ImportDialog({ onImport, onClose }) {
  const [json, setJson] = useState('');

  return (
    <Modal
      title="Import template"
      onClose={onClose}
      onSubmit={() => attempt(() => onImport(importTemplate(json)), 'Template not imported')}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancel
          </button>
          <button disabled={!json.trim()} className="btn btn-primary">
            Import
          </button>
        </>
      }
    >
      <textarea
        aria-label="Template JSON"
        className="field h-80"
        value={json}
        onChange={(event) => setJson(event.target.value)}
        placeholder="Paste template JSON here..."
        spellCheck={false}
      />
    </Modal>
  );
}
