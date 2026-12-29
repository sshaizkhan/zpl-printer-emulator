import { useEffect, useRef, useState } from 'react';
import { configurePrinter } from '../../api';
import { readingTime } from '../../examples';
import { changedPart } from '../../examples/changed-part';
import { errors, isTruthy, status } from '../../flags';
import { useActivePrinter, useStore } from '../../store';

const TICK = 50; // ms
const STOPPED = Symbol('stopped');

// What could disturb an example is switched off before it starts
const UNDISTURBED = Object.fromEntries([
  ...[...status, ...errors].filter(({ holds }) => holds).map(({ key }) => [key, false]),
  ['disableHqes', false],
]);

function findCommand(zpl, command) {
  const start = zpl.indexOf(command);
  return start < 0 ? null : { start, end: start + command.length };
}

/**
 * Plays the steps of an example on the printer. onType shows the ZPL of a step and the part to mark in it,
 * and onSend sends it.
 * step is the number of the current step, or null when nothing is played.
 */
export default function useWatch({ command, paper, printsLabels, steps }, { onType, onSend }) {
  const printer = useActivePrinter();
  const notify = useStore((state) => state.notify);
  const setQuiet = useStore((state) => state.setQuiet);
  const [step, setStep] = useState(null);
  const [paused, setPaused] = useState(false);
  const run = useRef(null); // { stopped, paused, skipped } while playing

  const play = async () => {
    if (run.current) return;
    const current = (run.current = { stopped: false, paused: false, skipped: false });

    const checkStopped = () => {
      if (current.stopped) throw STOPPED;
    };
    const wait = async (ms) => {
      for (let left = ms; left > 0 && !current.skipped;) {
        await new Promise((resolve) => setTimeout(resolve, TICK));
        checkStopped();
        if (!current.paused) left -= TICK;
      }
    };
    let typed = '';
    const type = async (zpl) => {
      // Only edit what is different in this label
      const { start, end, oldEnd } =
        printsLabels && typed ? changedPart(typed, zpl) : { start: 0, end: zpl.length, oldEnd: typed.length };
      const rest = typed.slice(oldEnd);
      const characters = Math.max(1, Math.ceil((end - start) / 24)); // at most 24 ticks
      for (let i = start + characters; i < end && !current.skipped; i += characters) {
        onType(zpl.slice(0, i) + rest, null);
        await wait(TICK);
      }
      onType(zpl, printsLabels ? (typed ? { start, end } : findCommand(zpl, command)) : null);
      typed = zpl;
      await wait(350);
    };

    const changes = Object.assign({}, UNDISTURBED, paper, ...steps.map(({ set }) => set));
    const before = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [
        key,
        typeof value === 'boolean' ? isTruthy(printer[key]) : (printer[key] ?? ''),
      ])
    );
    let restored = null;
    const restore = () => (restored ??= configurePrinter(printer.id, before, { keepalive: true }));
    // When the page is closed or loaded again, it does not come to the end of this function
    const leave = () => {
      current.stopped = true;
      restore().catch(() => {}); // nobody is there to read it
    };
    addEventListener('pagehide', leave);
    try {
      setQuiet(true); // the steps already say what happens
      await configurePrinter(printer.id, { ...UNDISTURBED, ...paper });
      for (const [i, { set, send, ...rest }] of steps.entries()) {
        checkStopped();
        current.skipped = false;
        setStep(i);
        if (send) await wait(900); // read first, then watch
        if (set) await configurePrinter(printer.id, set);
        if (send) {
          await type(send);
          checkStopped();
          await onSend(send);
        }
        await wait(readingTime({ ...rest, printsLabels }));
      }
      await wait(1500); // to see the end
    } catch (err) {
      if (err !== STOPPED) notify(`The example stopped: ${err.message}`, 'error');
    } finally {
      removeEventListener('pagehide', leave);
      await restore().catch((err) => notify(`The settings of the printer were not restored: ${err.message}`, 'error'));
      setQuiet(false);
      run.current = null;
      setStep(null);
      setPaused(false);
    }
  };

  const stop = () => {
    if (run.current) run.current.stopped = true;
  };
  const togglePaused = () => {
    run.current.paused = !paused;
    setPaused(!paused);
  };
  const next = () => {
    run.current.skipped = true;
    run.current.paused = false;
    setPaused(false);
  };

  // Another example, printer or tab was chosen
  useEffect(() => stop, []);

  return { step, paused, play, stop, togglePaused, next };
}
