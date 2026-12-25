import { useState } from 'react';
import { FileText, FlaskConical, Printer, Sparkles } from 'lucide-react';
import { print } from '../../api';
import { attempt, useActivePrinter } from '../../store';
import Modal from '../ui/Modal';

const HELLO_WORLD = `^XA
^CFA,50
^FO100,100
^FDHello World^FS
^XZ`;

const SHIPPING_LABEL = `^XA
^FO50,50^A0N,40,40^FDShipping Label^FS
^FO50,100^GB700,1,3^FS
^FO50,120^A0N,25,25^FDFrom: EN Systems Corp.^FS
^FO50,155^A0N,25,25^FD123 Main Street^FS
^FO50,190^A0N,25,25^FDNew York, NY 10001^FS
^FO50,240^GB700,1,3^FS
^FO50,260^A0N,25,25^FDTo: John Smith^FS
^FO50,295^A0N,25,25^FD456 Oak Avenue^FS
^FO50,330^A0N,25,25^FDLos Angeles, CA 90001^FS
^FO50,380^GB700,1,3^FS
^FO200,420^BQN,2,6^FDQA,https://example.com/track/12345^FS
^FO50,420^A0N,20,20^FDTracking: 1Z999AA10123456784^FS
^XZ`;

export default function TestDialog({ onClose }) {
  const { id } = useActivePrinter();
  const [zpl, setZpl] = useState('');
  const [printing, setPrinting] = useState(false);
  const [reply, setReply] = useState('');

  const submit = async () => {
    setPrinting(true);
    let response = '';
    const printed = await attempt(async () => (response = await print(id, zpl)), 'Not printed');
    setPrinting(false);
    setReply(response);
    if (printed && !response) onClose();
  };

  const loadFile = async ({ target: { files } }) => {
    if (files[0]) setZpl(await files[0].text());
  };

  return (
    <Modal
      title="ZPL Printer Test"
      icon={FlaskConical}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button disabled={printing || !zpl.trim()} className="btn-primary">
            <Printer size={16} />
            {printing ? 'Printing...' : 'Print'}
          </button>
        </>
      }
    >
      <div className="mb-3 flex gap-2">
        <button type="button" onClick={() => setZpl(HELLO_WORLD)} className="btn-secondary text-xs">
          <Sparkles size={14} />
          Hello World
        </button>
        <button type="button" onClick={() => setZpl(SHIPPING_LABEL)} className="btn-secondary text-xs">
          <FileText size={14} />
          Sample Label
        </button>
        <label className="btn-secondary cursor-pointer text-xs">
          <FileText size={14} />
          Load File
          <input type="file" className="hidden" accept=".raw,.bin,.txt,.zpl,.print" onChange={loadFile} />
        </label>
      </div>

      <textarea
        aria-label="ZPL"
        value={zpl}
        onChange={(event) => setZpl(event.target.value)}
        className="field font-mono"
        rows={16}
        placeholder="Paste ZPL data here or use one of the templates above..."
        spellCheck={false}
      />

      {reply && (
        <div className="mt-3">
          <h3 className="field-label">Printer reply</h3>
          <pre className="terminal">{reply.replaceAll('\x02', '<STX>').replaceAll('\x03', '<ETX>')}</pre>
        </div>
      )}
    </Modal>
  );
}
