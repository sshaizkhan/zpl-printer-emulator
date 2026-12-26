import { PROPERTIES, readProperty, writeProperty } from '@core/designer/properties.mjs';
import { Checkbox, DraftInput, Field, Select } from '../ui/fields';

export default function PropertiesForm({ element, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-x-2.5 gap-y-3">
      {PROPERTIES[element.type].map((field) => (
        <div key={field.label} className={field.wide ? 'col-span-2' : ''}>
          <Property
            field={field}
            value={readProperty(element, field)}
            onChange={(value) => onChange(writeProperty(element, field, value))}
          />
        </div>
      ))}
    </div>
  );
}

function Property({ field: { label, kind, options, step = 0.125 }, value, onChange }) {
  if (kind === 'checkbox') {
    return (
      <Checkbox checked={value} onChange={onChange}>
        {label}
      </Checkbox>
    );
  }
  return (
    <Field label={label}>
      {kind === 'select' ? (
        <Select value={value} onChange={onChange} options={options} />
      ) : (
        <DraftInput value={value} onChange={onChange} type={kind === 'number' ? 'number' : 'text'} step={step} />
      )}
    </Field>
  );
}
