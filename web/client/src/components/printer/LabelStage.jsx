import { useRef, useState } from 'react';
import { ArrowLeft, Code, Copy, Download, PenTool, Scissors, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { describeLabelSize } from '@core/label-size.mjs';
import { labelSize } from '@core/units.js';
import { configurePrinter, print, refill, removeLabel, startPrint, startPrinter, takeLabel } from '../../api';
import { copyText } from '../../clipboard';
import { useDesign } from '../../design';
import { isTruthy } from '../../flags';
import { IS_DEMO } from '../../is-demo';
import { SHIPPING_LABEL } from '../../samples';
import { attempt, useActivePrinter, useRunning, useServerError, useStore } from '../../store';
import LabelRoll from './LabelRoll';
import LabelStrip, { Paper } from './LabelStrip';

// What ends each reason that is not a fault. The other ones are settings.
const CONTINUE = { labelsLeft: 'New roll', labelNotTaken: 'Take the label', noStartSignal: 'Start signal' };
const PRINTING = { waiting: 0, heldBy: [], reason: '' };

/**
 * The virtual printer with the strip of labels that hang out of it, or one label on its own.
 * onOpen gets the ID of the label to show on its own, or null for the printer.
 * empty is shown while no label hangs out of the printer.
 */
export default function LabelStage({ hanging, opened, onOpen, empty }) {
  const printer = useActivePrinter();
  const editZpl = useStore((state) => state.editZpl);
  const tearOff = useStore((state) => state.tearOff);
  const selectTab = useStore((state) => state.selectTab);
  const openDesign = useDesign((state) => state.open);
  const connected = useStore((state) => state.connected);
  const [actualSize, setActualSize] = useState(false);
  const [feeding, setFeeding] = useState(0); // labels that are not all the way out of the printer
  const rollRef = useRef(null);
  const label = opened ?? hanging[0];
  const alone = opened || (label && actualSize);
  const finished = hanging.slice(feeding);

  const design = ({ zpl }) => {
    openDesign({ name: 'Printed label', zpl });
    selectTab('designer');
  };
  const backToPrinter = () => {
    setActualSize(false);
    onOpen(null);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="stage min-h-0 flex-1">
        {alone ? (
          <div className="flex min-h-full w-fit min-w-full p-6">
            {actualSize ? (
              <img src={label.image} alt="Printed label" className="m-auto max-w-none bg-white shadow-xl" />
            ) : (
              <div className="m-auto shadow-xl">
                <Paper label={label} />
              </div>
            )}
          </div>
        ) : (
          <div className="stage-printer">
            <PrinterFront printer={printer} printing={feeding > 0} rollRef={rollRef} />
            <LabelStrip
              labels={hanging}
              onOpen={({ id }) => onOpen(id)}
              onFeeding={setFeeding}
              onFed={(pixels) => rollRef.current.turn(pixels)}
            />
            {!label && (empty ?? (connected && <FirstSteps printer={printer} />))}
          </div>
        )}
      </div>

      {/* Also without a label, so that the stage keeps its size and the paper does not jump */}
      <div className="label-actions flex-none border-t border-line bg-surface">
        <div className="flex items-center gap-1 px-4 py-1.5">
          {alone ? (
            <button onClick={backToPrinter} title="Back to the printer" className="btn">
              <ArrowLeft size={16} />
              <span>Printer</span>
            </button>
          ) : (
            <button
              onClick={() => tearOff(finished[0])}
              disabled={finished.length === 0}
              title="Tear off the labels"
              className="btn"
            >
              <Scissors size={16} />
              <span>Tear off{finished.length > 1 ? ` ${finished.length} labels` : ''}</span>
            </button>
          )}
          {label && (
            <>
              <time className="mx-auto truncate px-1 text-muted">{new Date(label.timestamp).toLocaleString()}</time>
              <button onClick={() => editZpl(label.zpl)} title="Edit ZPL" className="btn">
                <Code size={16} />
                <span>Edit ZPL</span>
              </button>
              <button onClick={() => design(label)} title="Open in the designer" className="btn">
                <PenTool size={16} />
                <span>Design</span>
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function describePaper(printer) {
  const size = describeLabelSize(printer);
  return isTruthy(printer.sizeFromZpl) ? `Size from the ZPL, or ${size}` : size;
}

function PrinterFront({ printer, printing, rollRef }) {
  const connected = useStore((state) => state.connected);
  const running = useRunning(printer.id);
  const status = useStore((state) => state.printStatuses[printer.id] ?? PRINTING);
  const { waiting, heldBy, reason, labelsLeft, presented } = status;
  const loading = useStore((state) => state.loading);
  const held = connected && heldBy.length > 0;
  const busy = printing || loading;

  const continuePrinting = () =>
    attempt(async () => {
      if (heldBy.includes('labelNotTaken')) await takeLabel(printer.id, presented);
      if (heldBy.includes('noStartSignal')) await startPrint(printer.id);
      if (heldBy.includes('labelsLeft')) await refill(printer.id);
      const faults = heldBy.filter((key) => !CONTINUE[key]);
      if (faults.length) await configurePrinter(printer.id, Object.fromEntries(faults.map((key) => [key, false])));
    }, 'The printer cannot continue');

  return (
    <div className="relative z-10 w-full max-w-[440px] flex-none">
      <LabelRoll
        key={printer.id}
        ref={rollRef}
        size={printer.rollSize}
        left={printer.labelsLeft}
        length={labelSize(printer).height}
      />
      <div className="printer">
        <div className="printer-display" role="status">
          <span className={`led ${held ? 'led-held' : busy ? 'led-printing' : running ? 'led-on' : ''}`} />
          <div className="min-w-0 flex-1 leading-snug">
            <p className={held ? 'text-warn' : ''}>
              {!connected
                ? 'No connection'
                : held
                  ? `Not printing: ${reason}`
                  : loading
                    ? 'Warming up'
                    : printing
                      ? 'Printing'
                      : running
                        ? 'Ready'
                        : 'Offline'}
            </p>
            <p className="text-xs text-muted">
              {held ? `${waiting} label${waiting === 1 ? '' : 's'} waiting` : describePaper(printer)}
              {labelsLeft > 0 && `, ${labelsLeft} label${labelsLeft === 1 ? '' : 's'} left`}
            </p>
          </div>
          {held && (
            <button
              onClick={continuePrinting}
              className="flex-none rounded-md bg-warn px-2.5 py-1.5 font-sans font-medium text-black"
            >
              {(heldBy.length === 1 && CONTINUE[heldBy[0]]) || 'Clear and print'}
            </button>
          )}
        </div>
        <div className="printer-slot" />
      </div>
    </div>
  );
}

function FirstSteps({ printer: { id, port } }) {
  const running = useRunning(id);
  const serverError = useServerError(id);
  const loading = useStore((state) => state.loading);
  const command = `nc -w 1 ${location.hostname} ${port} < label.zpl`;

  if (loading) {
    return (
      <div className="mt-8 w-full max-w-[440px] animate-appear">
        <h2 className="text-xl tracking-tight">Your first label is on its way</h2>
        <p className="mt-1 text-muted">The renderer is loading, about 4 MB.</p>
      </div>
    );
  }

  return (
    <div className="mt-8 w-full max-w-[440px] animate-appear">
      <h2 className="text-xl tracking-tight">{running ? 'Waiting for a label' : 'This printer is off'}</h2>
      <p className="mb-4 mt-1 text-muted">
        {running
          ? IS_DEMO
            ? 'Send ZPL with the button above, or print a sample.'
            : 'Send ZPL from your application, or try it from a terminal.'
          : 'Turn it on to accept labels over the network. A sample prints right away.'}
      </p>
      {!running && serverError && <p className="mb-4 text-bad">It could not be turned on: {serverError}</p>}
      {running && !IS_DEMO && (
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
