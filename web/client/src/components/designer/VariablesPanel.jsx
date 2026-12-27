import { ChevronLeft, ChevronRight, Settings2, Table, X } from 'lucide-react';
import { useDesign, valuesOf } from '../../design';
import { Field, Input } from '../ui/fields';
import { IconButton } from './Inspector';

/**
 * The variables of the design with their values, which can come from the rows of a table.
 * variables: [{ name, label }], also for the fields of a stored format.
 */
export default function VariablesPanel({ variables, onOpenTable, onCheckTable, onDelimiters }) {
  const design = useDesign();
  const { delimiters, table, setValue, setTable } = design;
  const values = valuesOf(design);
  const placeholderOf = (name) => `${delimiters.open}${name}${delimiters.close}`;
  const showRow = (row) => setTable({ ...table, row: Math.min(Math.max(row, 0), table.rows.length - 1) });

  return (
    <section aria-label="Variables" className="designer-lists">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs font-medium text-muted">Variables</h3>
        <IconButton
          icon={Settings2}
          label="How variables are written"
          className="-mr-2 !h-7 !w-7"
          onClick={onDelimiters}
        />
      </div>
      {table && (
        <div className="mb-3 rounded-lg bg-sunken p-2 text-xs">
          <div className="flex items-center gap-1">
            <span className="mr-auto truncate font-medium" title={table.fileName}>
              {table.fileName}
            </span>
            <IconButton icon={X} label="Remove the table" className="!h-6 !w-6" onClick={() => setTable(null)} />
          </div>
          <div className="my-1 flex items-center">
            <IconButton
              icon={ChevronLeft}
              label="Row before"
              className="!h-7 !w-7"
              disabled={table.row === 0}
              onClick={() => showRow(table.row - 1)}
            />
            <span className="flex-1 text-center tabular-nums">
              Row {table.row + 1} of {table.rows.length}
            </span>
            <IconButton
              icon={ChevronRight}
              label="Row after"
              className="!h-7 !w-7"
              disabled={table.row === table.rows.length - 1}
              onClick={() => showRow(table.row + 1)}
            />
          </div>
          <button type="button" onClick={onCheckTable} className="btn btn-tinted h-7 w-full px-2 text-xs">
            Check and print all
          </button>
        </div>
      )}
      {variables.length ? (
        <div className="flex flex-col gap-2.5">
          {variables.map(({ name, label, number }) => {
            const column = table?.mapping[name];
            return (
              <Field key={name} label={label}>
                <Input
                  id={`value-${name}`}
                  className="!h-8"
                  value={values[name] ?? ''}
                  readOnly={column !== undefined}
                  title={column === undefined ? undefined : `From the column ${table.columns[column]}`}
                  placeholder={number === undefined ? placeholderOf(name) : 'Filled in when printed'}
                  onChange={({ target }) => setValue(name, target.value)}
                />
              </Field>
            );
          })}
          {!table && (
            <button
              type="button"
              onClick={onOpenTable}
              title="CSV, with the names of the variables in the first row"
              className="btn btn-outline h-8 px-2 text-xs"
            >
              <Table size={14} /> Values from a table
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-muted">
          Write <code>{placeholderOf('name')}</code> in a text or barcode for what your application fills in.
        </p>
      )}
    </section>
  );
}
