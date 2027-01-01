/** Records one printer with the Recorder of core, and keeps the last recordings as long as the printer. */
import { randomBytes } from 'node:crypto';
import { Recorder, findRecordingProblem } from '../../../core/index.js';
import { ToolError } from '../errors.mjs';

const MAX_RECORDINGS = 3;
export const MAX_DURATION = 600000; // ms

function countBy(events, keyOf) {
  const counts = {};
  for (const event of events) counts[keyOf(event)] = (counts[keyOf(event)] ?? 0) + 1;
  return counts;
}

export class Recordings {
  constructor(printer, clock) {
    Object.assign(this, { printer, clock });
    this.recorder = null; // while it records, and until stop() if it has ended by itself
    this.isOverdue = false;
    this.stopTimer = () => {};
    this.kept = new Map(); // by reference
  }

  get state() {
    if (!this.recorder) return 'off';
    if (!this.recorder.summary.running) return 'ended';
    return this.recorder.redacted ? 'metadata' : 'replayable';
  }

  start({ replayable }) {
    if (this.recorder) throw new ToolError('invalid_arguments', 'This printer is recorded already. Stop that first');
    const recorder = new Recorder(this.printer, { redacted: !replayable });
    this.recorder = recorder;
    this.isOverdue = false;
    this.stopTimer = this.clock.after(MAX_DURATION, () => {
      this.isOverdue = recorder.summary.running;
      recorder.stop();
    });
  }

  /** Ends the recording, and keeps it. Returns { recordingId, recording, summary }. */
  stop() {
    const { recorder } = this;
    if (!recorder) throw new ToolError('invalid_arguments', 'This printer is not recorded. Start that first');
    this.stopTimer();
    recorder.stop();
    this.recorder = null;
    const { recording } = recorder;
    const recordingId = `recording_${randomBytes(9).toString('base64url')}`;
    this.kept.set(recordingId, recording);
    if (this.kept.size > MAX_RECORDINGS) this.kept.delete(this.kept.keys().next().value);

    const { events, duration, redacted } = recording;
    const jobs = events.filter(({ type }) => type === 'job');
    const overTcp = jobs.filter(({ connection }) => connection !== undefined).length;
    const summary = {
      data: redacted ? 'metadata' : 'replayable',
      endedBy: recorder.isFull ? 'size' : this.isOverdue ? 'duration' : 'stop',
      durationMs: duration,
      events: countBy(events, ({ type }) => type),
      jobs: { send_zpl: jobs.length - overTcp, tcp: overTcp },
      replayProblem: findRecordingProblem(recording),
    };
    return { recordingId, recording, summary };
  }

  find(recordingId) {
    const recording = this.kept.get(recordingId);
    if (recording) return recording;
    const message = `This printer has no such recording. It keeps the last ${MAX_RECORDINGS}, and only its own`;
    throw new ToolError('not_found', message);
  }
}
