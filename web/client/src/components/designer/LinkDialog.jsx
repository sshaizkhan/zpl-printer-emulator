import { useEffect, useState } from 'react';
import { toLink } from '@core/designer/link.mjs';
import { copyText } from '../../clipboard';
import { useDesign, valuesOf } from '../../design';
import { IS_DEMO } from '../../is-demo';
import { Field, Select } from '../ui/fields';
import Modal from '../ui/Modal';

const DEMO = 'https://sshaizkhan.github.io/zpl-printer-emulator/';
const LONG = 8000; // characters. Some programs cut off links that are longer.

/** Where a link can lead. Others cannot open the address of this computer or of the desktop app. */
function addresses() {
  if (IS_DEMO) return [[location.origin + location.pathname, 'The online demo']];
  const demo = [DEMO, 'The online demo, for everyone'];
  if (window.desktop) return [demo];
  const here = [location.origin + location.pathname, `This server (${location.host})`];
  return /^(?:localhost|127\.|\[::1\])/.test(location.hostname) ? [demo, here] : [here, demo];
}

/** A link that contains the label. */
export default function LinkDialog({ density, onClose }) {
  const design = useDesign();
  const [options] = useState(addresses);
  const [address, setAddress] = useState(options[0][0]);
  const [part, setPart] = useState('');
  const link = part && `${address}#${part}`;

  useEffect(() => {
    const { name, zpl, delimiters } = design;
    toLink({ name, zpl, values: valuesOf(design), delimiters }, density).then(setPart);
  }, []);

  return (
    <Modal
      title="Link to this label"
      onClose={onClose}
      onSubmit={() => copyText(link).then(onClose)}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancel
          </button>
          <button disabled={!link} className="btn btn-primary">
            Copy the link
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Opens in">
          <Select options={options} value={address} onChange={setAddress} />
        </Field>
        <Field label="Link">
          <textarea
            readOnly
            rows={4}
            value={link}
            onFocus={({ target }) => target.select()}
            className="field text-xs"
          />
        </Field>
        <p className="text-xs leading-relaxed text-muted">
          The label is in the link itself, with the values of its variables. Browsers do not send that part to a server,
          but everyone who has the link can read it.
        </p>
        {link.length > LONG && (
          <p className="text-xs leading-relaxed text-warn">
            It has {link.length.toLocaleString()} characters, most likely because of images. Some programs cut off links
            that are so long. Send the ZPL file instead if it does not work.
          </p>
        )}
      </div>
    </Modal>
  );
}
