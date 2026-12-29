import profiles from '@core/profiles.json';
import { LABELS_PER_ROLL } from '@core/roll.js';
import { MAX_INCHES, UNITS_PER_INCH } from '@core/units.js';
import { isTruthy } from '../../flags';
import { IS_DEMO } from '../../is-demo';
import { useStore } from '../../store';
import { useSettingsForm } from '../../useSettingsForm';
import { Checkbox, Field, Input, Select } from '../ui/fields';
import Panel from '../ui/Panel';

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
const PROFILES = profiles.map(({ id, name }) => [id, name]);
const FILE_TYPES = [
  ['1', 'PNG'],
  ['2', 'PDF'],
  ['3', 'RAW'],
];

export default function SettingsPanel() {
  const togglePanel = useStore((state) => state.togglePanel);
  const close = () => togglePanel(null);
  const { printer, settings, change, save } = useSettingsForm(close);

  const input = (key) => ({
    value: settings[key] ?? '',
    onChange: (event) => change(key, event.target.value),
  });
  const select = (key) => ({ value: settings[key], onChange: (value) => change(key, value) });
  const checkbox = (key) => ({ checked: isTruthy(settings[key]), onChange: (checked) => change(key, checked) });
  const profile = profiles.find(({ id }) => id === settings.profile) ?? profiles[0];
  const selectProfile = (id) => {
    change('profile', id);
    for (const [key, value] of Object.entries(profiles.find((other) => other.id === id).settings)) change(key, value);
  };
  const maxOf = (side) => Number((MAX_INCHES[side] * (UNITS_PER_INCH[settings.unit] ?? 1)).toFixed(2));
  const isInfinite = settings.rollSize === null;
  const saveLabels = isTruthy(settings.saveLabels);

  // Only the desktop app can do this, see desktop/preload.js
  const chooseFolder = async () => {
    const folder = await window.desktop.chooseFolder();
    if (folder) change('path', folder);
  };

  return (
    <Panel
      title="Settings"
      onSubmit={save}
      footer={
        <>
          <button type="button" onClick={close} className="btn">
            Cancel
          </button>
          <button className="btn btn-primary">Save changes</button>
        </>
      }
    >
      <Section title="Printer">
        <Field label="Name" className="col-span-2">
          <Input {...input('name')} required />
        </Field>
        <Field label="Profile" className="col-span-2">
          <Select value={profile.id} onChange={selectProfile} options={PROFILES} />
          <span className="mt-1 block text-xs text-muted">
            Revision {profile.revision},{' '}
            {profile.verified ? 'compared with a real printer' : 'not compared with a real printer'}
          </span>
        </Field>
        <Field label="Model">
          <Input {...input('model')} placeholder="ZPL-EMULATOR" />
        </Field>
        <Field label="Firmware">
          <Input {...input('firmware')} placeholder="V5.0.0" />
        </Field>
        <Field label="Serial number" className="col-span-2">
          <Input {...input('serialNumber')} placeholder="Made from the port" />
        </Field>
      </Section>

      <Section title="Label">
        <Field label="Width">
          <Input {...input('width')} type="number" min="0.1" max={maxOf('width')} step="any" required />
        </Field>
        <Field label="Height">
          <Input {...input('height')} type="number" min="0.1" max={maxOf('height')} step="any" required />
        </Field>
        <Field label="Unit">
          <Select {...select('unit')} options={UNITS} />
        </Field>
        <Field label="Print density">
          <Select {...select('density')} options={DENSITIES} />
        </Field>
        <div className="col-span-2">
          <Checkbox {...checkbox('sizeFromZpl')}>Use the size in the ZPL (^PW and ^LL) if it has one</Checkbox>
          <Checkbox {...checkbox('simulateSpeed')}>Print as slowly as a real printer, at the speed of ^PR</Checkbox>
        </div>
      </Section>

      <Section title="Roll">
        <div className="col-span-2">
          <Checkbox
            checked={isInfinite}
            onChange={(checked) => change('rollSize', checked ? null : (printer.rollSize ?? LABELS_PER_ROLL))}
          >
            Infinite roll, which never has to be refilled
          </Checkbox>
        </div>
        {!isInfinite && (
          <Field label="Labels on a full roll" className="col-span-2">
            <Input {...input('rollSize')} type="number" min="0" max="1000000" required />
            <span className="mt-1 block text-xs text-muted">Another number puts in a new roll.</span>
          </Field>
        )}
      </Section>

      {!IS_DEMO && (
        <>
          <Section title="Network">
            <Field label="Host">
              <Input {...input('host')} required />
            </Field>
            <Field label="Port">
              <Input {...input('port')} type="number" min="1" max="65535" required />
            </Field>
            <div className="col-span-2">
              <Checkbox {...checkbox('keepTcpSocket')}>Keep connections open</Checkbox>
            </div>
          </Section>

          <Section title="Files">
            <div className="col-span-2">
              <Checkbox {...checkbox('saveLabels')}>Save labels to disk</Checkbox>
            </div>
            {saveLabels && (
              <>
                <div className="col-span-2 flex items-end gap-2">
                  <Field label="Folder" className="min-w-0 flex-1">
                    <Input {...input('path')} required />
                  </Field>
                  {window.desktop && (
                    <button type="button" onClick={chooseFolder} className="btn btn-outline">
                      Choose
                    </button>
                  )}
                </div>
                <Field label="File type">
                  <Select {...select('filetype')} options={FILE_TYPES} />
                </Field>
              </>
            )}
          </Section>
        </>
      )}
    </Panel>
  );
}

function Section({ title, children }) {
  return (
    <section>
      <h3 className="mb-2.5 font-medium">{title}</h3>
      <div className="grid grid-cols-2 gap-3">{children}</div>
    </section>
  );
}
