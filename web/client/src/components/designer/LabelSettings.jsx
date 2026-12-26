import { configurePrinter } from '../../api';
import { useDesign } from '../../design';
import { attempt, useStore } from '../../store';
import { DraftInput, Field, Select } from '../ui/fields';
import { Buttons, LengthInput } from './Inspector';
import { sizeInDots, SIZES } from './templates';
import { dotsPer, UNITS } from './units';

/** The label itself, shown while nothing is selected. size and paper are { width, height } in dots. */
export default function LabelSettings({ printer, size, paper, copies, density, actions }) {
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
        Select an element to change it. Hold Shift to select more, and Alt to drag without snapping.
      </p>
    </div>
  );
}
