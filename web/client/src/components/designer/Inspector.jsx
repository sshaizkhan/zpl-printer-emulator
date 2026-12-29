import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Braces,
  ChevronDown,
  ChevronUp,
  Copy,
  Group,
  Trash2,
  Ungroup,
} from 'lucide-react';
import { isRecall } from '@core/designer/parse.mjs';
import { propertiesOf } from '@core/designer/properties.mjs';
import { useDesign } from '../../design';
import { Checkbox, DraftInput, Field, Select } from '../ui/fields';
import { fromDots, stepOf, toDots } from './units';

const ALIGNMENTS = [
  ['left', 'Align left', AlignStartVertical],
  ['center', 'Center horizontally', AlignCenterVertical],
  ['right', 'Align right', AlignEndVertical],
  ['top', 'Align top', AlignStartHorizontal],
  ['middle', 'Center vertically', AlignCenterHorizontal],
  ['bottom', 'Align bottom', AlignEndHorizontal],
];
const DISTRIBUTIONS = [
  ['x', 'Same space between, horizontally', AlignHorizontalDistributeCenter],
  ['y', 'Same space between, vertically', AlignVerticalDistributeCenter],
];
const KINDS = {
  text: 'Text',
  barcode: 'Barcode',
  box: 'Box',
  circle: 'Circle',
  ellipse: 'Ellipse',
  diagonal: 'Diagonal line',
  image: 'Image',
  symbol: 'Symbol',
  other: 'Other element',
};

const kindOf = (field) => {
  if (isRecall(field)) return 'Stored format';
  return field.isFixed ? 'Value for a stored format' : KINDS[field.kind];
};

export function IconButton({ icon: Icon, label, className = '', ...props }) {
  return (
    <button type="button" title={label} aria-label={label} className={`btn h-8 w-8 px-0 ${className}`} {...props}>
      <Icon size={16} />
    </button>
  );
}

/** A number of dots, shown in the chosen unit. */
export function LengthInput({ value, onChange, density, min = 0, empty, ...props }) {
  const unit = useDesign((state) => state.unit);
  const change = (text) => {
    if (empty && !text) onChange(0);
    const dots = toDots(parseFloat(text), unit, density);
    if (dots >= min) onChange(dots);
  };
  return (
    <DraftInput
      type="number"
      step={stepOf(unit)}
      min={0}
      placeholder={empty}
      value={empty && !value ? '' : fromDots(value, unit, density)}
      onChange={change}
      {...props}
    />
  );
}

/** The properties of the selected elements. fonts are the paths of those that the printer has stored. */
export default function Inspector({ items, actions, density, variables, fonts }) {
  const count = items.length;
  const [{ field, box }] = items;
  const { group } = field;
  const delimiters = useDesign((state) => state.delimiters);
  const isGroup = count > 1 && group && items.every((item) => item.field.group === group);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-0.5">
        <h3 className="mr-auto truncate font-semibold">
          {count > 1 ? `${isGroup ? 'Group of ' : ''}${count} elements` : kindOf(field)}
        </h3>
        {count === 1 && (
          <>
            <IconButton icon={ChevronUp} label="Print earlier, below others" onClick={() => actions.reorder(-1)} />
            <IconButton icon={ChevronDown} label="Print later, above others" onClick={() => actions.reorder(1)} />
          </>
        )}
        {count > 1 && !isGroup && <IconButton icon={Group} label="Group (Ctrl + G)" onClick={actions.group} />}
        {count > 1 && items.some((item) => item.field.group) && (
          <IconButton icon={Ungroup} label="Ungroup (Ctrl + Shift + G)" onClick={actions.ungroup} />
        )}
        <IconButton icon={Copy} label="Duplicate (Ctrl + D)" onClick={actions.duplicate} />
        <IconButton icon={Trash2} label="Delete (Del)" className="btn-danger" onClick={actions.remove} />
      </div>

      {items.some((item) => !item.field.isFixed) && (
        <div className="flex justify-between rounded-lg bg-sunken p-0.5" role="group" aria-label="Align">
          {ALIGNMENTS.map(([side, label, icon]) => (
            <IconButton key={side} icon={icon} label={label} onClick={() => actions.align(side)} />
          ))}
          {actions.countUnits() > 2 &&
            DISTRIBUTIONS.map(([axis, label, icon]) => (
              <IconButton key={axis} icon={icon} label={label} onClick={() => actions.distribute(axis)} />
            ))}
        </div>
      )}

      {count === 1 && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-3.5">
          {propertiesOf(field).map((property) => (
            <Property
              key={property.id}
              property={property}
              value={property.get(field, delimiters)}
              density={density}
              variables={variables}
              fonts={fonts}
              onChange={(value) => actions.setProperty(property, value, box)}
            />
          ))}
        </div>
      )}
      {count === 1 && isRecall(field) && (
        <p className="text-xs leading-relaxed text-muted">
          This label only gives it values. To change the rest, open the label that stores it.
        </p>
      )}
      {count === 1 && field.kind === 'image' && (
        <p className="text-xs leading-relaxed text-muted">
          Drag the corner to keep its proportions, or a side to stretch it.
        </p>
      )}
      {count === 1 && group && (
        <button type="button" onClick={actions.selectGroup} className="btn btn-outline h-8 text-xs">
          <Group size={14} /> Select its group
        </button>
      )}
    </div>
  );
}

function Property({ property, value, onChange, density, variables, fonts }) {
  const { id, label, type, optionsFor, min, max, empty, wide, waits } = property;
  let options = optionsFor?.(value) ?? property.options;
  if (id === 'font') {
    // A label can name a font that this printer does not have
    const files = value.length === 1 || fonts.includes(value) ? fonts : [value, ...fonts];
    options = [...options, ...files.map((path) => [path, path || 'No file'])];
  }
  if (type === 'content')
    return <ContentInput id={`property-${id}`} label={label} value={value} onChange={onChange} variables={variables} />;
  if (type === 'toggle') {
    return (
      <div className="col-span-2 -my-1.5">
        <Checkbox checked={value} onChange={onChange}>
          {label}
        </Checkbox>
      </div>
    );
  }
  if (type === 'buttons') {
    return (
      <div className="col-span-2" role="group" aria-label={label}>
        <span className="mb-1 block text-xs text-muted">{label}</span>
        <Buttons options={options} value={value} onChange={onChange} />
      </div>
    );
  }
  const changeNumber = (text) => {
    const number = Math.round(parseFloat(text));
    if (number >= min && number <= max) onChange(number);
  };
  return (
    <Field label={label} className={wide ? 'col-span-2' : ''}>
      {type === 'select' && <Select options={options} value={value} onChange={onChange} />}
      {type === 'length' && (
        <LengthInput
          id={`property-${id}`}
          value={value}
          onChange={onChange}
          density={density}
          min={min}
          empty={empty}
          waits={waits}
        />
      )}
      {type === 'text' && <DraftInput value={value} onChange={onChange} />}
      {type === 'number' && (
        <DraftInput type="number" min={min} max={max} value={value} onChange={changeNumber} waits={waits} />
      )}
    </Field>
  );
}

export function Buttons({ options, value, onChange }) {
  return (
    <div className="flex rounded-lg bg-sunken p-0.5">
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={`h-8 flex-1 rounded-md px-1 text-xs font-medium ${
            option === value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function ContentInput({ id, label, value, onChange, variables }) {
  // The next name that is not used yet
  const newName = () => {
    let number = 1;
    while (variables.includes(`variable${number}`)) number++;
    return `variable${number}`;
  };
  const { open, close } = useDesign((state) => state.delimiters);
  const insert = (name) => onChange(`${value}${open}${name}${close}`);

  return (
    <div className="col-span-2">
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor={id} className="text-xs text-muted">
          {label}
        </label>
        <span className="relative inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
          <Braces size={13} />
          Insert variable
          <select
            aria-label="Insert variable"
            value=""
            onChange={({ target }) => insert(target.value === '+' ? newName() : target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          >
            <option value="" disabled>
              Insert variable
            </option>
            {variables.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            <option value="+">New variable</option>
          </select>
        </span>
      </div>
      <textarea
        id={id}
        rows={Math.min(Math.max(value.split('\n').length, Math.ceil(value.length / 30), 2), 6)}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="field py-2 font-sans text-sm"
        style={{ background: 'rgb(var(--surface))' }}
      />
    </div>
  );
}
