/** Tells what has happened in a printer, records it, and does it again with another one. */
import { z } from 'zod';
import { findRecordingProblem, replay } from '../../../../core/index.js';
import { ToolError } from '../../errors.mjs';
import { toHolds } from '../faults.mjs';
import { MAX_DURATION } from '../recordings.mjs';
import { WRITES, codes, printerId, toText } from './arguments.mjs';

const MAX_LENGTH = 300; // characters of a reply or message in a difference
const PRIVATE = ['message', 'scenario', 'id']; // these can quote a label, or tell nothing

/** An event without the texts of labels, replies and errors. Those of a job are in list_print_jobs. */
function toMetadata(event) {
  const kept = Object.entries(event).filter(([key]) => !PRIVATE.includes(key));
  return {
    ...Object.fromEntries(kept),
    ...(event.heldBy && { heldBy: toHolds(event.heldBy) }),
    ...(event.error !== undefined && { error: true }),
  };
}

const describeEvent = ({ seq, time, type, ...details }) => {
  const facts = Object.entries(details).map(([key, value]) => `${key} ${JSON.stringify(value)}`);
  return [`${seq} ${time.slice(11, 23)} ${type}`, ...facts].join(' ');
};

export const listPrinterEvents = {
  name: 'list_printer_events',
  title: 'List what happened in a virtual printer',
  description:
    'Lists connections, jobs, commands, replies, labels and faults of a printer in their order, without the data of labels. Use it to find out why a job waited or a reply is missing.',
  input: z.strictObject({
    printerId,
    afterEvent: z.int().min(0).default(0),
    job: z.int().min(1).optional().describe('Only events of this job, and what holds the printer'),
    limit: z.int().min(1).max(200).default(50),
  }),
  output: z.strictObject({
    events: z.array(z.looseObject({ seq: z.int(), time: z.string(), type: z.string() })),
    more: z.boolean().describe('Whether there are later ones'),
    expired: z.boolean().describe('Whether some after afterEvent are not kept any more'),
  }),
  codes,
  async run({ afterEvent, job, limit }, { session: { timeline } }) {
    const kept = timeline.after(0);
    const isMeant = (event) => job === undefined || event.job === job || ['status', 'settings'].includes(event.type);
    const found = kept.filter((event) => event.seq > afterEvent && isMeant(event));
    const result = {
      events: found.slice(0, limit).map(toMetadata),
      more: found.length > limit,
      expired: kept.length > 0 && kept[0].seq > afterEvent + 1,
    };
    const lines = [
      `${result.events.length} events${result.more ? ', and there are later ones' : ''}.`,
      ...(result.expired ? ['Some earlier ones are not kept any more.'] : []),
      ...result.events.map(describeEvent),
    ];
    return { result, text: toText(lines) };
  },
};

export const startRecording = {
  name: 'start_recording',
  title: 'Record a virtual printer',
  description:
    'Starts to record what a printer receives and does, for at most 10 minutes. Only with replayable does it keep the labels and replies, which replay_recording needs.',
  input: z.strictObject({ printerId, replayable: z.boolean().default(false) }),
  output: z.strictObject({ data: z.enum(['metadata', 'replayable']) }),
  annotations: WRITES,
  codes,
  async run({ replayable }, { session: { recordings } }) {
    recordings.start({ replayable });
    const data = replayable ? 'replayable' : 'metadata';
    return { result: { data }, text: `Recording ${replayable ? 'everything' : 'without labels and replies'}.` };
  },
};

export const stopRecording = {
  name: 'stop_recording',
  title: 'End a recording',
  description: 'Ends the recording of a printer, and summarizes it. The printer keeps its last 3.',
  input: z.strictObject({
    printerId,
    returnRecording: z.boolean().default(false).describe('Whether to return all of it, which can be long'),
  }),
  output: z.strictObject({
    recordingId: z.string(),
    data: z.enum(['metadata', 'replayable']),
    endedBy: z.enum(['stop', 'size', 'duration']).describe('With size or duration, the rest is missing'),
    durationMs: z.number(),
    events: z.record(z.string(), z.int()).describe('How many of each type'),
    jobs: z.strictObject({ send_zpl: z.int(), tcp: z.int() }),
    replayProblem: z.string().nullable().describe('Why it cannot be replayed'),
    recording: z.looseObject({}).nullable(),
    tooLarge: z.boolean().describe('Whether it is too large to be returned'),
  }),
  annotations: WRITES,
  codes,
  async run({ returnRecording }, { session: { limits, recordings } }) {
    const { recordingId, recording, summary } = recordings.stop();
    const fits = () => Buffer.byteLength(JSON.stringify(recording)) < limits.responseBytes / 2;
    const tooLarge = returnRecording && !fits();
    const result = { recordingId, ...summary, recording: returnRecording && !tooLarge ? recording : null, tooLarge };
    const { endedBy, durationMs, events, jobs, replayProblem } = summary;
    const lines = [
      `${recordingId}: ${Math.round(durationMs)} ms, ${jobs.send_zpl} jobs of send_zpl and ${jobs.tcp} over TCP.`,
      `Events: ${
        Object.entries(events)
          .map(([type, number]) => `${number} ${type}`)
          .join(', ') || 'none'
      }.`,
      ...(endedBy === 'stop' ? [] : [`It is not complete: it reached the limit of its ${endedBy}.`]),
      replayProblem ? `It cannot be replayed: ${replayProblem}` : 'It can be replayed.',
      ...(tooLarge ? ['It is too large to be returned.'] : []),
    ];
    return { result, text: toText(lines) };
  },
};

const shorten = (value) =>
  value &&
  Object.fromEntries(
    Object.entries(value).map(([key, part]) => [key, typeof part === 'string' ? part.slice(0, MAX_LENGTH) : part])
  );

/** It runs in the thread for tools without a printer, see ../printers.mjs. */
export const replayRecording = {
  name: 'replay_recording',
  title: 'Replay a recording',
  description:
    'Does what was recorded again with a new printer, and returns the first difference. The recorded printer stays as it is. Needs printerId and recordingId, or a whole recording.',
  input: z
    .strictObject({
      printerId: z.string().optional(),
      recordingId: z.string().optional().describe('From stop_recording'),
      recording: z.looseObject({}).optional(),
    })
    .refine(
      ({ printerId: id, recordingId, recording }) =>
        recording ? id === undefined && recordingId === undefined : id !== undefined && recordingId !== undefined,
      'needs either printerId and recordingId, or recording'
    ),
  output: z.strictObject({
    match: z.boolean(),
    compared: z.int().describe('Replies, labels, errors and changes of the status'),
    difference: z
      .strictObject({
        event: z.int().nullable().describe('Its number n in the recording, or null if it was not recorded'),
        job: z.int().nullable(),
        type: z.string(),
        at: z.number().describe('Milliseconds since the start'),
        expected: z.looseObject({}).nullable(),
        actual: z.looseObject({}).nullable(),
      })
      .nullable(),
  }),
  codes,
  async run({ recording }, { printer }) {
    const problem = findRecordingProblem(recording);
    if (problem) throw new ToolError('invalid_arguments', `recording: ${problem}`);
    if (recording.duration > MAX_DURATION) {
      throw new ToolError('invalid_arguments', `recording: It is longer than ${MAX_DURATION} ms`);
    }
    const { match, mismatch, events } = await replay(recording, { render: printer.render });
    const difference = mismatch && {
      event: mismatch.event,
      job: recording.events[mismatch.event - 1]?.job ?? null,
      type: mismatch.type,
      at: mismatch.at,
      expected: shorten(mismatch.expected),
      actual: shorten(mismatch.actual),
    };
    const result = { match, compared: events, difference };
    if (match) return { result, text: `The same: ${events} events were compared.` };
    const { event, job, type, at, expected, actual } = difference;
    const where = event === null ? 'an event that was not recorded' : `event ${event}`;
    const lines = [
      `First difference: ${type}, ${where}${job === null ? '' : ` of job ${job}`}, at ${at} ms.`,
      `Recorded: ${JSON.stringify(expected)}`.slice(0, 450),
      `Replayed: ${JSON.stringify(actual)}`.slice(0, 450),
    ];
    return { result, text: toText(lines) };
  },
};
