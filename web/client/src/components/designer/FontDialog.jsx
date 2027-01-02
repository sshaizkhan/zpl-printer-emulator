import { useState } from 'react';
import { Upload } from 'lucide-react';
import { print } from '../../api';
import { attempt, useStore } from '../../store';
import { Field, Input } from '../ui/fields';
import Modal from '../ui/Modal';
import { download } from '../../files';

const MAX_BYTES = 4_000_000; // twice as many characters are sent
const SIGNATURES = ['00010000', '4f54544f', '74727565']; // TrueType, OpenType and that of Apple

const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const pathOf = (name) => `E:${name}.TTF`;

// The name of a file as a printer can store it. Another one than those of the stored fonts, which it would replace
function freeName(fileName, fonts) {
  const letters = fileName.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9]/g, '');
  const name = letters.slice(0, 8).toUpperCase() || 'FONT';
  let free = name;
  for (let i = 2; fonts.includes(pathOf(free)); i++) free = `${name.slice(0, 8 - String(i).length)}${i}`;
  return free;
}

/**
 * Text in a font that the printer has stored, or that is stored now. fonts are their paths, such as E:LOGO.TTF.
 * onStored is called after one was added, and onAdd gets the path of the chosen one.
 */
export default function FontDialog({ printer, fonts, onStored, onAdd, onClose }) {
  const notify = useStore((state) => state.notify);
  const [file, setFile] = useState(null); // { name, hex, size }
  const [busy, setBusy] = useState(false);
  const name = file?.name.toUpperCase().replace(/[^A-Z0-9]/g, '') ?? '';
  const isTaken = fonts.includes(pathOf(name));
  const command = file && `~DYE:${name},A,T,${file.size},,${file.hex.toUpperCase()}`;

  const read = async ({ target }) => {
    const [chosen] = target.files;
    target.value = '';
    if (!chosen) return;
    if (chosen.size > MAX_BYTES) {
      notify(`${chosen.name} is larger than ${MAX_BYTES / 1_000_000} MB`, 'error');
      return;
    }
    const hex = toHex(new Uint8Array(await chosen.arrayBuffer()));
    if (!SIGNATURES.some((signature) => hex.startsWith(signature))) {
      notify(`${chosen.name} is not a TTF or OTF font`, 'error');
      return;
    }
    setFile({ name: freeName(chosen.name, fonts), hex, size: chosen.size });
  };
  const store = async () => {
    setBusy(true);
    const done = await attempt(() => print(printer.id, command), 'Font not stored');
    setBusy(false);
    if (!done) return;
    onStored();
    onAdd(pathOf(name));
  };

  return (
    <Modal
      title="Text in your own font"
      size="sm"
      onClose={onClose}
      onSubmit={store}
      footer={
        <>
          {file && (
            <button
              type="button"
              disabled={!name}
              onClick={() => download(new Blob([command]), name, 'zpl')}
              title="Send this file to a real printer once, so that it has the font too"
              className="btn mr-auto"
            >
              Save for a printer
            </button>
          )}
          <button type="button" onClick={onClose} className="btn">
            Cancel
          </button>
          <button disabled={!name || busy} className="btn btn-primary">
            {busy ? 'Storing...' : isTaken ? 'Replace and add' : 'Store and add'}
          </button>
        </>
      }
    >
      {fonts.length > 0 && (
        <section aria-label="Stored fonts" className="mb-4">
          <h3 className="mb-1 text-xs text-muted">Stored on {printer.name}</h3>
          <ul className="-mx-2">
            {fonts.map((font) => (
              <li key={font}>
                <button
                  type="button"
                  onClick={() => onAdd(font)}
                  className="w-full rounded-md px-2 py-1.5 text-left font-mono text-[13px] hover:bg-sunken"
                >
                  {font}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <label className="btn btn-outline w-full cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-accent">
        <Upload size={16} /> {file ? 'Choose another file' : 'Choose a TTF or OTF file'}
        <input type="file" accept=".ttf,.otf" onChange={read} className="sr-only" aria-label="Font file" />
      </label>
      {file && (
        <Field label="Name on the printer" className="mt-4">
          <Input value={file.name} maxLength={8} onChange={({ target }) => setFile({ ...file, name: target.value })} />
        </Field>
      )}
      {isTaken && (
        <p role="status" className="mt-2 text-xs leading-relaxed text-warn">
          {pathOf(name)} is stored already. This font replaces it, also on the labels that use it.
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-muted">
        The font is stored on drive E: of {printer.name}, and labels name it with ^A@. A real printer needs the same
        file.
      </p>
    </Modal>
  );
}
