import { useEffect, useRef, useState } from 'react';
import { checkable, printable } from '@core/designer/slots.mjs';
import { check, print } from '../../api';
import { useDesign, valuesOf } from '../../design';
import { attempt, useStore } from '../../store';
import { Field, Select } from '../ui/fields';
import Modal from '../ui/Modal';

const AT_ONCE = 4; // checks
const PRINT_AT_ONCE = 20; // labels
const MAX_SHOWN = 200; // rows with problems
const NONE = '-';

/**
 * Which column each variable gets, whether all rows fit on the label, and printing them. zpl is that of the design,
 * with the usual prefixes.
 */
export default function TableDialog({ printer, zpl, variables, onClose }) {
  const design = useDesign();
  const notify = useStore((state) => state.notify);
  const { delimiters, table, setTable } = design;
  const [progress, setProgress] = useState(null); // { action, done } while something runs
  const [found, setFound] = useState(null); // [{ row, problems }]
  const isOpen = useRef(true);
  const count = table.rows.length;

  useEffect(() => {
    isOpen.current = true; // in development, React runs this twice
    return () => {
      isOpen.current = false;
    };
  }, []);

  const map = (name, column) => {
    const { [name]: _, ...others } = table.mapping;
    setTable({ ...table, mapping: column === NONE ? others : { ...others, [name]: Number(column) } });
    setFound(null);
  };

  const checkAll = async () => {
    const result = [];
    let next = 0;
    let done = 0;
    let failed = false;
    const work = async () => {
      while (next < count && isOpen.current && !failed) {
        const row = next++;
        const problems = await check(printer.id, checkable(zpl, valuesOf(design, row), delimiters).text);
        const serious = problems.filter(({ severity }) => severity !== 'info');
        if (serious.length) result.push({ row, problems: serious });
        setProgress({ action: 'Checking', done: ++done });
      }
    };
    setFound(null);
    setProgress({ action: 'Checking', done: 0 });
    const succeeded = await attempt(
      () =>
        Promise.all(
          Array.from({ length: AT_ONCE }, () =>
            work().catch((err) => {
              failed = true;
              throw err;
            })
          )
        ),
      'Not checked'
    );
    if (!isOpen.current) return;
    setProgress(null);
    if (succeeded) setFound(result.sort((a, b) => a.row - b.row));
  };

  const printAll = async () => {
    setProgress({ action: 'Printing', done: 0 });
    let done = 0;
    const succeeded = await attempt(async () => {
      while (done < count && isOpen.current) {
        const rows = Array.from({ length: Math.min(PRINT_AT_ONCE, count - done) }, (_, i) => done + i);
        const values = rows.map((row) => valuesOf(design, row));
        await print(printer.id, printable(zpl, values, delimiters));
        done += rows.length;
        if (isOpen.current) setProgress({ action: 'Printing', done });
      }
    }, 'Not all printed');
    if (succeeded) notify(`Sent ${done} labels to ${printer.name}`, 'success');
    if (!isOpen.current) return;
    setProgress(null);
    if (succeeded) onClose();
  };

  return (
    <Modal
      title={table.fileName}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn mr-auto">
            {progress ? 'Stop' : 'Close'}
          </button>
          <button type="button" onClick={checkAll} disabled={!!progress} className="btn btn-outline">
            Check all rows
          </button>
          <button type="button" onClick={printAll} disabled={!!progress} className="btn btn-primary">
            Print {count} {count === 1 ? 'label' : 'labels'}
          </button>
        </>
      }
    >
      <h3 className="mb-2 text-xs font-medium text-muted">The column for each variable</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {variables.map(({ name, label }) => (
          <Field key={name} label={label}>
            <Select
              disabled={!!progress}
              options={[[NONE, 'None, use the value that was typed'], ...table.columns.map((column, i) => [i, column])]}
              value={table.mapping[name] ?? NONE}
              onChange={(column) => map(name, column)}
            />
          </Field>
        ))}
      </div>

      {progress && (
        <div className="mt-5" role="status">
          <p className="mb-1.5 text-xs text-muted">
            {progress.action} {progress.done} of {count}
          </p>
          <progress value={progress.done} max={count} className="h-1.5 w-full" />
        </div>
      )}
      {found && (
        <section aria-label="Result" className="mt-5">
          <h3 className="mb-1 font-medium">
            {found.length ? `${found.length} of ${count} rows have problems` : `All ${count} rows are fine`}
          </h3>
          <ul className="-mx-2">
            {found.slice(0, MAX_SHOWN).map(({ row, problems }) => (
              <li key={row}>
                <button
                  type="button"
                  title="Show this row on the label"
                  onClick={() => {
                    setTable({ ...table, row });
                    onClose();
                  }}
                  className="flex w-full gap-3 rounded-md px-2 py-1.5 text-left text-xs hover:bg-sunken"
                >
                  <span className="w-14 flex-none font-medium tabular-nums">Row {row + 1}</span>
                  <span className="min-w-0 flex-1 break-words">
                    {problems.map(({ command, message, start }) => (
                      <span key={`${start} ${message}`} className="block">
                        {command && <code className="font-semibold">{command}</code>} {message}
                      </span>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {found.length > MAX_SHOWN && (
            <p className="mt-1 text-xs text-muted">And {found.length - MAX_SHOWN} more rows</p>
          )}
        </section>
      )}
    </Modal>
  );
}
