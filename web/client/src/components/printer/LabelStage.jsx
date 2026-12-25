import { useState } from 'react';
import { Code, Copy, Download, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { describeLabelSize } from '@core/designer/template.mjs';
import { configurePrinter, print, removeLabel, startPrinter } from '../../api';
import { copyText } from '../../clipboard';
import { SHIPPING_LABEL } from '../../samples';
import { attempt, useActivePrinter, useStore } from '../../store';

const PRINTING = { waiting: 0, heldBy: [], reason: '' };

/** The virtual printer, with the label hanging out of it. */
export default function LabelStage({ label }) {
  const printer = useActivePrinter();
  const editZpl = useStore((state) => state.editZpl);
  const [actualSize, setActualSize] = useState(false);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="stage min-h-0 flex-1">
        {label && actualSize ? (
          <img src={label.image} alt="Printed label" className="m-6 max-w-none bg-white shadow-xl" />
        ) : (
          <div className="flex min-h-full flex-col items-center px-4 pb-6 pt-6">
            <PrinterFront printer={printer} />
            {label ? (
              <div className="overflow-hidden px-8 pb-10">
                <img key={label.id} src={label.image} alt="Printed label" className="paper animate-feed" />
              </div>
            ) : (
              <FirstSteps printer={printer} />
            )}
          </div>
        )}
      </div>

      {label && (
        <div className="label-actions flex-none border-t border-line bg-surface">
          <div className="flex items-center gap-1 px-4 py-1.5">
            <time className="mr-auto truncate text-muted">{new Date(label.timestamp).toLocaleString()}</time>
            <button onClick={() => editZpl(label.zpl)} title="Edit ZPL" className="btn">
              <Code size={16} />
              <span>Edit ZPL</span>
            </button>
            <button
              onClick={() => setActualSize(!actualSize)}
              aria-pressed={actualSize}
              title="Actual size"
              className="btn"
            >
              {actualSize ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
              <span>Actual size</span>
            </button>
            <a href={label.image} download={`label-${label.id}.png`} title="Download" className="btn">
              <Download size={16} />
              <span>Download</span>
            </a>
            <button
              onClick={() => attempt(() => removeLabel(label), 'Label not removed')}
              title="Delete"
              className="btn btn-danger"
            >
              <Trash2 size={16} />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PrinterFront({ printer }) {
  const running = useStore((state) => state.tcpStatuses[printer.id]?.running);
  const { waiting, heldBy, reason } = useStore((state) => state.printStatuses[printer.id] ?? PRINTING);
  const held = heldBy.length > 0;

  const clearFaults = () =>
    attempt(
      () => configurePrinter(printer.id, Object.fromEntries(heldBy.map((key) => [key, false]))),
      'Faults not cleared'
    );

  return (
    <div className="printer">
      <div className="printer-display" role="status">
        <span className={`led ${held ? 'led-held' : running ? 'led-on' : ''}`} />
        <div className="min-w-0 flex-1 leading-snug">
          <p className={held ? 'text-warn' : ''}>{held ? `Not printing: ${reason}` : running ? 'Ready' : 'Offline'}</p>
          <p className="text-xs text-muted">
            {held ? `${waiting} label${waiting === 1 ? '' : 's'} waiting` : describeLabelSize(printer)}
          </p>
        </div>
        {held && (
          <button
            onClick={clearFaults}
            className="flex-none rounded-md bg-warn px-2.5 py-1.5 font-sans font-medium text-black"
          >
            Clear and print
          </button>
        )}
      </div>
      <div className="printer-slot" />
    </div>
  );
}

function FirstSteps({ printer: { id, port } }) {
  const running = useStore((state) => state.tcpStatuses[id]?.running);
  const command = `nc -w 1 ${location.hostname} ${port} < label.zpl`;

  return (
    <div className="mt-8 w-full max-w-[440px]">
      <h2 className="text-xl tracking-tight">{running ? 'Waiting for a label' : 'This printer is off'}</h2>
      <p className="mb-4 mt-1 text-muted">
        {running
          ? 'Send ZPL from your application, or try it from a terminal.'
          : 'Turn it on to accept labels over the network. A sample prints right away.'}
      </p>
      {running && (
        <div className="reply mb-4 flex items-center gap-2 py-1.5 pr-1.5 text-[13px]">
          <code className="mr-auto">{command}</code>
          <button
            onClick={() => copyText(command)}
            className="rounded-md p-2 hover:bg-white/10"
            title="Copy the command"
          >
            <Copy size={15} />
          </button>
        </div>
      )}
      <div className="flex gap-2">
        {!running && (
          <button onClick={() => startPrinter(id).catch(console.error)} className="btn btn-primary">
            Turn on
          </button>
        )}
        <button onClick={() => attempt(() => print(id, SHIPPING_LABEL), 'Not printed')} className="btn btn-outline">
          Print a sample
        </button>
      </div>
    </div>
  );
}
