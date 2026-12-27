import { useEffect, useState } from 'react';
import { tokenize } from '@core/designer/parse.mjs';
import { listCommands } from '../../api';

const GUIDE = 'https://docs.zebra.com/us/en/printers/software/zpl-pg.html';

let loaded = null; // they never change

/** What the server knows about the commands of ZPL, [] until then. */
export function useCommands() {
  const [commands, setCommands] = useState([]);
  useEffect(() => {
    let isCurrent = true;
    loaded ??= listCommands().catch(() => {
      loaded = null; // it can work the next time
      return [];
    });
    loaded.then((list) => isCurrent && setCommands(list));
    return () => {
      isCurrent = false;
    };
  }, []);
  return commands;
}

/** Explains the command at the caret, and marks the parameter there. */
export default function CommandHelp({ zpl, caret, commands }) {
  const token = tokenize(zpl).findLast(({ start, end }) => caret > start && caret <= end);
  const command = token && commands.find(({ name }) => name === token.name);
  if (!command) {
    return <p className="text-xs leading-relaxed text-muted">Type ^ for a list of the commands.</p>;
  }
  const { name, label, parameters } = command;
  const typed = zpl.slice(token.start + name.length, caret);
  const active = caret >= token.start + name.length ? typed.split(',').length - 1 : -1;

  return (
    <section aria-label="Command" className="text-xs leading-relaxed">
      <h3 className="mb-1 text-[13px]">
        <code className="font-semibold text-accent">{name}</code> {label ?? 'No description'}
      </h3>
      {parameters.length > 0 && (
        <ol className="-mx-2">
          {parameters.map((parameter, i) => (
            <li
              key={i}
              aria-current={i === active || undefined}
              className={`rounded-md px-2 py-0.5 ${i === active ? 'bg-accent/[0.12] text-ink' : 'text-muted'}`}
            >
              <span className={i === active ? 'font-semibold' : 'text-ink'}>{parameter.name}</span>:{' '}
              {parameter.expected}
            </li>
          ))}
        </ol>
      )}
      {!parameters.length && !/^\^(?:XA|XZ|FS|FR|FD|FV|FX)$/.test(name) && (
        <p className="text-muted">
          Its parameters are in{' '}
          <a href={GUIDE} target="_blank" rel="noreferrer" className="text-accent hover:underline">
            Zebra's programming guide
          </a>
          .
        </p>
      )}
    </section>
  );
}
