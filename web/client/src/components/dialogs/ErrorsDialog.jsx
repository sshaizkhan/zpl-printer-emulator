import { AlertTriangle, Save } from 'lucide-react';
import { errors, errorStatus, isTruthy, warnings } from '../../flags';
import { Checkbox } from '../ui/fields';
import Modal from '../ui/Modal';
import { useSettingsForm } from './useSettingsForm';

const GROUPS = [
  {
    title: 'Errors',
    flags: errors,
    headingColors: 'text-red-700 dark:text-red-400',
    panelColors: 'border-red-200 bg-red-50/50 dark:border-red-900/30 dark:bg-red-900/10',
  },
  {
    title: 'Warnings',
    flags: warnings,
    headingColors: 'text-amber-700 dark:text-amber-400',
    panelColors: 'border-amber-200 bg-amber-50/50 dark:border-amber-900/30 dark:bg-amber-900/10',
  },
];

export default function ErrorsDialog({ onClose }) {
  const { settings, change, save } = useSettingsForm(onClose);

  return (
    <Modal
      title="Errors & Warnings (~HQES)"
      icon={AlertTriangle}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button className="btn-danger">
            <Save size={16} />
            Save
          </button>
        </>
      }
    >
      <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
        Configure which errors and warnings the emulator reports when a <code>~HQES</code> command is received.
      </p>

      <div className="panel mb-4 p-3">
        <Checkbox checked={!isTruthy(settings.disableHqes)} onChange={(on) => change('disableHqes', !on)}>
          Support <code>~HQES</code> (uncheck to emulate a 3rd-party printer that doesn't respond to this command)
        </Checkbox>
      </div>

      {GROUPS.map(({ title, flags, headingColors, panelColors }) => (
        <section key={title} className="mb-4">
          <h3 className={`mb-2 text-sm font-semibold ${headingColors}`}>{title}</h3>
          <div className={`grid grid-cols-2 gap-x-4 rounded-lg border p-3 ${panelColors}`}>
            {flags.map(({ key, label }) => (
              <Checkbox key={key} checked={isTruthy(settings[key])} onChange={(checked) => change(key, checked)}>
                {label}
              </Checkbox>
            ))}
          </div>
        </section>
      ))}

      <h3 className="field-label">~HQES Response Preview</h3>
      <pre className="terminal">{errorStatus(settings).join('\n')}</pre>
    </Modal>
  );
}
