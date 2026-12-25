import { configurePrinter } from '../../api';
import { errors, errorStatus, isTruthy, status, warnings } from '../../flags';
import { attempt, useActivePrinter, useStore } from '../../store';
import { Checkbox } from '../ui/fields';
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
