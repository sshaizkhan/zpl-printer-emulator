import { useEffect, useRef, useState } from 'react';
import { configurePrinter } from '../../api';
import { readingTime } from '../../examples';
import { errors, isTruthy, status } from '../../flags';
import { useActivePrinter, useStore } from '../../store';

const TICK = 50; // ms
const STOPPED = Symbol('stopped');

// What could disturb an example is switched off before it starts
const UNDISTURBED = Object.fromEntries([
  ...[...status, ...errors].filter(({ holds }) => holds).map(({ key }) => [key, false]),
  ['disableHqes', false],
]);

/**
 * Plays the steps of an example on the printer. onType shows the ZPL of a step, and onSend sends it.
 * step is the number of the current step, or null when nothing is played.
 */
export default function useWatch({ steps }, { onType, onSend }) {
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
    const type = async (zpl) => {
      const characters = Math.max(1, Math.ceil(zpl.length / 24)); // at most 24 ticks
      for (let end = characters; end < zpl.length && !current.skipped; end += characters) {
        onType(zpl.slice(0, end));
        await wait(TICK);
      }
      onType(zpl);
      await wait(350);
    };

    const changes = Object.assign({}, UNDISTURBED, ...steps.map(({ set }) => set));
    const before = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [
        key,
        typeof value === 'boolean' ? isTruthy(printer[key]) : (printer[key] ?? ''),
      ])
    );
    try {
      setQuiet(true); // the steps already say what happens
      await configurePrinter(printer.id, UNDISTURBED);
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
        await wait(readingTime(rest));
      }
      await wait(1500); // to see the end
    } catch (err) {
      if (err !== STOPPED) notify(`The example stopped: ${err.message}`, 'error');
    } finally {
      await configurePrinter(printer.id, before).catch((err) =>
        notify(`The settings of the printer were not restored: ${err.message}`, 'error')
      );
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
