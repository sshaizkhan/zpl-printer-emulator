import { errors, status, warnings } from './flags';

const FLAGS = [...status, ...errors, ...warnings];
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const seconds = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const REPLIES = {
  sending: 'Sends a reply',
  returned: 'Reply',
  suppressed: 'Reply held back',
  'not connected': 'Reply not sent',
};
const REASONS = {
  suppressed: 'The printer is set to never answer',
  'not connected': 'The client has closed the connection',
};
const DROPS = { tcpDropAfter: 'as set in Faults', full: 'because the printer is full' };
const WAITS = { labelsLeft: 'Paper out', labelNotTaken: 'Label not taken', noStartSignal: 'No start signal' };
const AUTHORS = { user: 'Settings changed', printer: 'The printer has changed', scenario: 'Changed by the scenario' };

const nameOf = (key) => FLAGS.find((flag) => flag.key === key)?.label ?? WAITS[key] ?? key;

// What to show for each event of core/trace.js
const EVENTS = {
  started: () => ({ title: 'Accepts connections' }),
  stopped: () => ({ title: 'Accepts no connections any more' }),
  connected: () => ({ title: 'Connected' }),
  ended: () => ({ title: 'The client has finished sending' }),
  disconnected: () => ({ title: 'Disconnected' }),
  received: ({ bytes }) => ({ direction: 'in', title: `Received ${plural(bytes, 'byte')}` }),
  job: ({ bytes }) => ({ title: `Reads ${plural(bytes, 'byte')}` }),
  command: ({ command, message, answered }) =>
    answered === false
      ? { title: command, details: 'Not answered, as set for this printer', level: 'warn' }
      : { title: command, details: message },
  reply: ({ bytes, result }) => ({
    direction: 'out',
    title: `${REPLIES[result]}: ${plural(bytes, 'byte')}`,
    details: REASONS[result],
    level: REASONS[result] && 'warn',
  }),
  'reply-sent': ({ error }) =>
    error
      ? { title: 'The reply has failed', details: error, level: 'bad' }
      : { title: 'Reply handed to the network', details: 'The client can still miss it' },
  // waiting: received before, but not read yet. Some of it can still be printed. Older recordings do not have it
  dropped: ({ bytes, reason, waiting = 0 }) => ({
    title:
      reason === 'full'
        ? `Connection reset, ${waiting ? 'at least ' : ''}${plural(bytes, 'byte')} lost`
        : `Connection reset after ${plural(bytes, 'byte')}`,
    details: DROPS[reason] + (waiting ? `. ${plural(waiting, 'byte')} received before were not read yet` : ''),
    level: 'bad',
  }),
  queued: ({ label, copies, bytes }) => ({
    title: `Label ${label} accepted`,
    details: `${copies === 1 ? '1 copy' : `${copies} copies`}, ${plural(bytes, 'byte')}`,
  }),
  rendered: ({ ms, error }) =>
    error ? { title: 'Not rendered', details: error, level: 'bad' } : { title: `Rendered in ${seconds(ms)}` },
  printed: ({ label, copy, waited, took }) => ({
    title: `Label ${label} printed`,
    details: `Copy ${copy}, waited ${seconds(waited)}, took ${seconds(took)}`,
    level: 'ok',
  }),
  cancelled: ({ copies, active }) => ({
    title: `Cancelled ${copies === 1 ? '1 copy' : `${copies} copies`}`,
    details: active && 'The one that is on its way out is still printed',
  }),
  error: ({ message, isPrinted }) => ({
    title: isPrinted ? 'Printed without a barcode' : 'Not printed',
    details: message,
    level: 'bad',
  }),
  'not-saved': ({ label, message }) => ({ title: `Label ${label} not saved`, details: message, level: 'bad' }),
  status: ({ waiting, heldBy, labelsLeft }) => {
    const left = labelsLeft === undefined ? '' : `${labelsLeft} left on the roll`;
    return heldBy.length
      ? {
          title: `Held: ${heldBy.map(nameOf).join(', ')}`,
          details: `${plural(waiting, 'label')} waiting`,
          level: 'warn',
        }
      : { title: 'Prints', details: left };
  },
  settings: ({ by, changes }) => ({
    title: AUTHORS[by],
    details: Object.entries(changes)
      .map(([key, value]) => `${nameOf(key)}: ${value}`)
      .join(', '),
  }),
  'zpl-settings': () => ({ title: 'What ZPL had set was reset or put back', details: 'For an example' }),
  roll: ({ labels }) => ({ title: 'New roll', details: labels === null ? 'Infinite' : plural(labels, 'label') }),
  'label-taken': () => ({ title: 'Label taken' }),
  'start-print': () => ({ title: 'Start signal' }),
  scenario: ({ scenario }) => ({ title: 'Scenario started', details: scenario }),
  'scenario-cancelled': () => ({ title: 'Scenario cancelled' }),
};

/** { title, details, level, direction } of an event. level is ok, warn or bad, and direction in or out. */
export const describeEvent = ({ type, ...event }) => ({
  details: '',
  ...JSON.parse(JSON.stringify(EVENTS[type](event))),
});
