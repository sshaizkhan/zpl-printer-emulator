import { useState } from 'react';
import { fillText, variablesOf } from '@core/designer/parse.mjs';
import { useDesign } from '../../design';
import { Checkbox, Field, Input } from '../ui/fields';
import Modal from '../ui/Modal';

const isValid = (text) => /^[^\s^~\w.,-]+(?:\S*[^\s^~\w.,-])?$/.test(text) && !/[\^~]/.test(text);

/** What stands before and after the name of a variable. */
export default function DelimitersDialog({ onClose }) {
  const { zpl, delimiters, change } = useDesign();
  const [open, setOpen] = useState(delimiters.open);
  const [close, setClose] = useState(delimiters.close);
  const [rewrites, setRewrites] = useState(true);
  const names = variablesOf(zpl, delimiters);
  const next = { open: open.trim(), close: close.trim() };
  const canSave = isValid(next.open) && isValid(next.close);

  const save = () => {
    const renamed = Object.fromEntries(names.map((name) => [name, next.open + name + next.close]));
    change({ delimiters: next, zpl: rewrites ? fillText(zpl, renamed, delimiters) : zpl });
    onClose();
  };

  return (
    <Modal
      title="How variables are written"
      size="sm"
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancel
          </button>
          <button disabled={!canSave} className="btn btn-primary">
            Use these
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Before the name">
          <Input className="font-mono" value={open} onChange={({ target }) => setOpen(target.value)} />
        </Field>
        <Field label="After the name">
          <Input className="font-mono" value={close} onChange={({ target }) => setClose(target.value)} />
        </Field>
      </div>
      <p className="mb-2 mt-3 text-xs text-muted">
        {canSave ? (
          <>
            A variable then looks like <code>{`${next.open}name${next.close}`}</code>.
          </>
        ) : (
          'Use signs such as ${ and }, but no letters, digits, ^ or ~.'
        )}
      </p>
      {names.length > 0 && (
        <Checkbox checked={rewrites} onChange={setRewrites}>
          Also rewrite the {names.length === 1 ? 'variable' : `${names.length} variables`} on this label
        </Checkbox>
      )}
    </Modal>
  );
}
