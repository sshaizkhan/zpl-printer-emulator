import { useState } from 'react';
import {
  Barcode,
  ChevronDown,
  ChevronUp,
  Circle,
  Copyright,
  Group,
  Hexagon,
  Image,
  Slash,
  Square,
  Type,
} from 'lucide-react';
import { describeField } from '@core/designer/parse.mjs';
import { readContent } from '@core/designer/edit.mjs';
import { useDesign } from '../../design';
import { DRAG_TYPE } from './Canvas';
import { ELEMENTS, MORE_ELEMENTS } from './insert';

const ICONS = {
  text: Type,
  barcode: Barcode,
  box: Square,
  circle: Circle,
  ellipse: Circle,
  diagonal: Slash,
  image: Image,
  symbol: Copyright,
};

/** The elements to add, and those on the label. children are shown below. */
export default function SidePanel({ items, onAdd, children }) {
  const { selection, select, delimiters } = useDesign();
  const [showsMore, setShowsMore] = useState(false);

  return (
    <div className="designer-side">
      <section aria-label="Add">
        <h3 className="mb-2 text-xs font-medium text-muted">Add</h3>
        <div className="designer-elements">
          {[...ELEMENTS, ...(showsMore ? MORE_ELEMENTS : [])].map(({ id, label, title, icon: Icon, asks }) => (
            <button
              key={id}
              draggable={!asks}
              title={title}
              onDragStart={({ dataTransfer }) => dataTransfer.setData(DRAG_TYPE, id)}
              onClick={() => onAdd(id)}
              className="flex h-16 flex-col items-center justify-center gap-1.5 rounded-lg border border-line bg-surface text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
            >
              <Icon size={19} strokeWidth={1.75} />
              {label}
            </button>
          ))}
          <button
            aria-expanded={showsMore}
            onClick={() => setShowsMore(!showsMore)}
            className="btn designer-more h-8 gap-1 px-1 text-xs"
          >
            {showsMore ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {showsMore ? 'Fewer' : 'More'}
          </button>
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
                  <span className="truncate">{describeField(field, readContent(field, delimiters))}</span>
                  {field.group && <Group size={12} className="ml-auto flex-none opacity-50" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {children}
    </div>
  );
}
