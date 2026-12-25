import { Save, Settings } from 'lucide-react';
import { isTruthy, status as statusFlags } from '../../flags';
import { Checkbox, Field, Input, Select } from '../ui/fields';
import Modal from '../ui/Modal';
import { useSettingsForm } from './useSettingsForm';

const DENSITIES = [
  ['6', '6 dpmm (152 dpi)'],
  ['8', '8 dpmm (203 dpi)'],
  ['12', '12 dpmm (300 dpi)'],
  ['24', '24 dpmm (600 dpi)'],
];
const UNITS = [
  ['1', 'inches (in)'],
  ['2', 'centimeters (cm)'],
  ['3', 'millimeters (mm)'],
  ['4', 'pixels (px)'],
];
const FILE_TYPES = [
  ['1', 'PNG'],
  ['2', 'PDF'],
  ['3', 'RAW'],
];

export default function SettingsDialog({ onClose }) {
  const { settings, change, save } = useSettingsForm(onClose);

  const input = (key) => ({
    value: settings[key] ?? '',
    onChange: (event) => change(key, event.target.value),
  });
  const select = (key) => ({ value: settings[key], onChange: (value) => change(key, value) });
  const checkbox = (key) => ({ checked: isTruthy(settings[key]), onChange: (checked) => change(key, checked) });
  const saveLabels = isTruthy(settings.saveLabels);

  return (
    <Modal
      title={`Settings: ${settings.name}`}
      icon={Settings}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button className="btn-primary">
            <Save size={16} />
            Save Changes
          </button>
        </>
      }
    >
      <Section title="Printer Identity">
        <Field label="Printer Name" className="col-span-6">
          <Input {...input('name')} required />
        </Field>
        <Field label="Model" className="col-span-2">
          <Input {...input('model')} placeholder="ZPL-EMULATOR" />
        </Field>
        <Field label="Firmware" className="col-span-2">
          <Input {...input('firmware')} placeholder="V5.0.0" />
        </Field>
        <Field label="Serial Number" className="col-span-2">
          <Input {...input('serialNumber')} placeholder="Made from the port" />
        </Field>
      </Section>

      <Section title="Label">
        <Field label="Print Density" className="col-span-3">
          <Select {...select('density')} options={DENSITIES} />
        </Field>
        <Field label="Unit" className="col-span-3">
          <Select {...select('unit')} options={UNITS} />
        </Field>
        <Field label="Width" className="col-span-3">
          <Input {...input('width')} type="number" min="0.1" step="any" required />
        </Field>
        <Field label="Height" className="col-span-3">
          <Input {...input('height')} type="number" min="0.1" step="any" required />
        </Field>
      </Section>

      <Section title="Network">
        <Field label="Host" className="col-span-3">
          <Input {...input('host')} required />
        </Field>
        <Field label="Port" className="col-span-3">
          <Input {...input('port')} type="number" min="1" max="65535" required />
        </Field>
        <div className="col-span-6">
          <Checkbox {...checkbox('keepTcpSocket')}>Keep TCP socket alive</Checkbox>
        </div>
      </Section>

      <Section title="Storage">
        <div className="col-span-3 self-end">
          <Checkbox {...checkbox('saveLabels')}>Save labels to disk</Checkbox>
        </div>
        <Field label="File Type" className="col-span-3">
          <Select {...select('filetype')} options={FILE_TYPES} disabled={!saveLabels} />
        </Field>
        <Field label="Save Directory" className="col-span-6">
          <Input {...input('path')} disabled={!saveLabels} required />
        </Field>
      </Section>

      <Section title="ZPL Status (~HS)">
        {statusFlags.map(({ key, label }) => (
          <div key={key} className="col-span-2">
            <Checkbox {...checkbox(key)}>{label}</Checkbox>
          </div>
        ))}
      </Section>
    </Modal>
  );
}

function Section({ title, children }) {
  return (
    <section className="mb-5">
      <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
      <div className="panel grid grid-cols-6 gap-3 p-4">{children}</div>
    </section>
  );
}
