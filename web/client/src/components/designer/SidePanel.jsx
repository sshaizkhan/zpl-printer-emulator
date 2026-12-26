import { Barcode, Circle, Hexagon, Image, Slash, Square, Type } from 'lucide-react';
import { describeField } from '@core/designer/parse.mjs';
import { readContent } from '@core/designer/edit.mjs';
import { useDesign } from '../../design';
import { Field, Input } from '../ui/fields';
import { DRAG_TYPE } from './Canvas';
import { ELEMENTS } from './insert';

const ICONS = {
  text: Type,
  barcode: Barcode,
  box: Square,
  circle: Circle,
  ellipse: Circle,
  diagonal: Slash,
  image: Image,
};

/** The elements to add, those on the label, and its variables. */
export default function SidePanel({ items, variables, onAdd }) {
  const { selection, select, values, setValue } = useDesign();

  return (
    <div className="designer-side">
      <section aria-label="Add">
        <h3 className="mb-2 text-xs font-medium text-muted">Add</h3>
        <div className="designer-elements">
          {ELEMENTS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              draggable={id !== 'image'}
              onDragStart={({ dataTransfer }) => dataTransfer.setData(DRAG_TYPE, id)}
              onClick={() => onAdd(id)}
              className="flex h-16 flex-col items-center justify-center gap-1.5 rounded-lg border border-line bg-surface text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
            >
              <Icon size={19} strokeWidth={1.75} />
              {label}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="On the label" className="designer-lists">
        <h3 className="mb-1 text-xs font-medium text-muted">On the label</h3>
        {!items.length && <p className="text-xs text-muted">Nothing yet</p>}
        <ul className="-mx-2">
          {items.map(({ field, error }) => {
            const Icon = ICONS[field.kind] ?? Hexagon;
            const isSelected = selection.includes(field.index);
            return (
              <li key={field.index}>
                <button
                  aria-pressed={isSelected}
                  title={error}
                  onClick={(event) => {
                    const others = selection.filter((index) => index !== field.index);
                    if (!event.shiftKey) select([field.index]);
                    else select(isSelected ? others : [...others, field.index]);
                  }}
                  className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] ${
                    isSelected ? 'bg-accent/[0.12] text-accent' : error ? 'text-bad hover:bg-sunken' : 'hover:bg-sunken'
                  }`}
                >
                  <Icon size={14} className="flex-none opacity-70" />
                  <span className="truncate">{describeField(field, readContent(field))}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Variables" className="designer-lists">
        <h3 className="mb-2 text-xs font-medium text-muted">Variables</h3>
        {variables.length ? (
          <div className="flex flex-col gap-2.5">
            {variables.map((name) => (
              <Field key={name} label={name}>
                <Input
                  className="!h-8"
                  value={values[name] ?? ''}
                  placeholder={`{{${name}}}`}
                  onChange={({ target }) => setValue(name, target.value)}
                />
              </Field>
            ))}
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-muted">
            Write <code>{'{{name}}'}</code> in a text or barcode for what your application fills in.
          </p>
        )}
      </section>
    </div>
  );
}
