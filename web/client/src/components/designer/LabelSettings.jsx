import { Copy } from 'lucide-react';
import { toFormatPath } from '@core/designer/slots.mjs';
import { configurePrinter } from '../../api';
import { copyText } from '../../clipboard';
import { useDesign } from '../../design';
import { attempt, useStore } from '../../store';
import { Checkbox, DraftInput, Field, Select } from '../ui/fields';
import { Buttons, IconButton, LengthInput } from './Inspector';
import { sizeInDots, SIZES } from './templates';
import { dotsPer, UNITS } from './units';

/**
 * The label itself, shown while nothing is selected. size and paper are { width, height } in dots. format is null, or
 * { path, zpl } with the ZPL that prints it, for a label that is stored on the printer.
 */
export default function LabelSettings({ printer, size, paper, copies, format, density, actions }) {
  const { unit, setUnit } = useDesign();
  const notify = useStore((state) => state.notify);
  const sizes = SIZES.map(([, width, height]) => sizeInDots(width, height, density));
  const preset = sizes.findIndex(({ width, height }) => width === size.width && height === size.height);
  // A dot or two of rounding is no other paper
  const isOther = ['width', 'height'].some((side) => Math.abs(size[side] - paper[side]) > density / 2);

  const usePaper = async () => {
    // Not less than this, or the last dots would be cut off
    const mm = (dots) => String(Math.ceil((dots / dotsPer('mm', density)) * 100 - 0.01) / 100);
    const changes = { width: mm(size.width), height: mm(size.height), unit: '3' };
    const done = await attempt(() => configurePrinter(printer.id, changes), 'Paper not changed');
    if (done) notify(`${printer.name} now has labels of ${changes.width} x ${changes.height} mm`, 'success');
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <h3 className="flex h-8 items-center font-semibold">Label</h3>
      <Field label="Size">
        <Select
          options={[...(preset < 0 ? [[-1, 'Custom']] : []), ...SIZES.map(([name], i) => [i, name])]}
          value={preset}
          onChange={(value) => sizes[value] && actions.setSize(sizes[value])}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Width">
          <LengthInput
            min={density}
            density={density}
            value={size.width}
            onChange={(width) => actions.setSize({ width })}
          />
        </Field>
        <Field label="Height">
          <LengthInput
            min={density}
            density={density}
            value={size.height}
            onChange={(height) => actions.setSize({ height })}
          />
        </Field>
        <Field label="Copies">
          <DraftInput
            type="number"
            min={1}
            value={copies}
            onChange={(value) => value > 0 && actions.setCopies(Math.round(value))}
          />
        </Field>
      </div>
      <div>
        <Checkbox checked={!!format} onChange={actions.setStored}>
          Store it on the printer as a format
        </Checkbox>
        {format && (
          <div className="mt-2 flex flex-col gap-3">
            <Field label="Stored as">
              <DraftInput
                value={format.path}
                onChange={(text) => toFormatPath(text) && actions.setFormat(toFormatPath(text))}
              />
            </Field>
            <p className="text-xs leading-relaxed text-muted">
              Drive E: keeps it when the printer is turned off, and R: does not. Send this to print it:
            </p>
            <div className="relative">
              <pre className="overflow-x-auto rounded-lg bg-sunken p-2.5 pr-9 text-xs leading-relaxed">
                {format.zpl}
              </pre>
              <IconButton
                icon={Copy}
                label="Copy what prints it"
                className="absolute right-1 top-1 !h-7 !w-7"
                onClick={() => copyText(format.zpl)}
              />
            </div>
          </div>
        )}
      </div>
      <div role="group" aria-label="Unit">
        <span className="mb-1 block text-xs text-muted">Unit</span>
        <Buttons options={UNITS} value={unit} onChange={setUnit} />
      </div>
      {isOther && (
        <div className="rounded-lg bg-warn/10 p-3 text-xs leading-relaxed">
          <p>{printer.name} has paper of another size.</p>
          <button type="button" onClick={usePaper} className="mt-1 font-medium text-accent hover:underline">
            Load paper of this size
          </button>
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted">
        Select an element to change it. Hold Shift to select more, and Alt to drag without snapping. Ctrl + G groups
        what is selected.
      </p>
    </div>
  );
}
