import { useState } from 'react';
import { configurePrinter, refill } from '../../api';
import { errors, errorStatus, isTruthy, status, warnings } from '../../flags';
import { IS_DEMO } from '../../is-demo';
import { attempt, useActivePrinter, useStore } from '../../store';
import { Checkbox, Field, Input } from '../ui/fields';
import Panel from '../ui/Panel';

const GROUPS = [
  { title: 'Status', command: '~HS', flags: status },
  { title: 'Errors', command: '~HQES', flags: errors },
  { title: 'Warnings', command: '~HQES', flags: warnings },
];

/** Faults apply at once, unlike the settings. */
export default function FaultsPanel() {
  const printer = useActivePrinter();
  const setSettings = useStore((state) => state.setSettings);

  const change = async (key, value) => {
    setSettings(printer.id, { ...printer, [key]: value });
    const changed = await attempt(() => configurePrinter(printer.id, { [key]: value }), 'Fault not changed');
    if (!changed) setSettings(printer.id, printer);
  };

  return (
    <Panel title="Faults">
      <p className="text-muted">
        Changes apply at once. Labels wait while a fault stops the printer, and print when you clear it.
      </p>

      {GROUPS.map(({ title, command, flags }) => (
        <section key={title}>
          <h3 className="mb-1.5 flex items-baseline justify-between font-medium">
            {title}
            <code className="text-muted">{command}</code>
          </h3>
          <div className="grid grid-cols-2 gap-x-4">
            {flags.map(({ key, label }) => (
              <Checkbox key={key} checked={isTruthy(printer[key])} onChange={(checked) => change(key, checked)}>
                {label}
              </Checkbox>
            ))}
          </div>
        </section>
      ))}

      <section>
        <h3 className="mb-1.5 font-medium">Paper and labels</h3>
        <Field label="Labels left on the roll">
          <AmountInput
            value={printer.labelsLeft}
            none={null}
            placeholder="Infinite"
            onChange={(labels) => attempt(() => refill(printer.id, labels), 'Roll not changed')}
          />
        </Field>
        <div className="mt-1.5">
          <Checkbox checked={isTruthy(printer.labelSensor)} onChange={(checked) => change('labelSensor', checked)}>
            Wait until each label is taken after ^MMP, and for a start signal after ^MMA
          </Checkbox>
        </div>
      </section>

      {!IS_DEMO && (
        <section>
          <h3 className="mb-1.5 flex items-baseline justify-between font-medium">
            Connection
            <code className="text-muted">TCP</code>
          </h3>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <Field label="Delay (ms)">
              <AmountInput value={printer.tcpDelay} onChange={(value) => change('tcpDelay', value)} />
            </Field>
            <Field label="Drop after (bytes)">
              <AmountInput value={printer.tcpDropAfter} onChange={(value) => change('tcpDropAfter', value)} />
            </Field>
            <div className="col-span-2">
              <Checkbox checked={isTruthy(printer.tcpNoReply)} onChange={(checked) => change('tcpNoReply', checked)}>
                Print, but never answer
              </Checkbox>
            </div>
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-2 font-medium">
          Reply to <code>~HQES</code>
        </h3>
        <pre className="reply">{errorStatus(printer).join('\n')}</pre>
        <div className="mt-2">
          <Checkbox checked={isTruthy(printer.disableHqes)} onChange={(checked) => change('disableHqes', checked)}>
            Do not answer, like printers that lack this command
          </Checkbox>
        </div>
      </section>
    </Panel>
  );
}

/** Applies a number when the user is done, because half of it would already be another one. none is for no number. */
function AmountInput({ value, none = 0, placeholder = 'Off', onChange }) {
  const [draft, setDraft] = useState(null);
  const shown = value === none ? '' : String(value ?? '');

  const apply = () => {
    setDraft(null);
    if (draft !== null && draft !== shown) onChange(draft || none);
  };

  return (
    <Input
      type="number"
      min="0"
      placeholder={placeholder}
      value={draft ?? shown}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={apply}
      onKeyDown={(event) => event.key === 'Enter' && apply()}
    />
  );
}
