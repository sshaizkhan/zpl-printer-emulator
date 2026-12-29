import { useEffect, useRef, useState } from 'react';
import { Circle, FileUp, Pause, Play, Square, Trash2 } from 'lucide-react';
import * as api from '../../api';
import { describeEvent } from '../../diagnostics';
import { IS_DEMO } from '../../is-demo';
import { attempt, useActivePrinter, useStore } from '../../store';
import { download } from '../designer/files';
import { Checkbox, Input, Select } from '../ui/fields';
import Panel from '../ui/Panel';

const POLL_MS = 500;
const MAX_EVENTS = 1000; // the server keeps as many
const ALL = 'all';
const NO_CONNECTION = 'none';

const SOURCES = { [ALL]: () => true, [NO_CONNECTION]: ({ connection }) => connection === undefined };

const COLORS = { bad: 'text-bad', warn: 'text-warn', ok: 'text-ok' };
const DIRECTIONS = { in: '→', out: '←' };

/** What the printer received, answered and printed, as it happens. */
export default function DiagnosticsPanel() {
  const { id, name } = useActivePrinter();
  const notify = useStore((state) => state.notify);
  const [paused, setPaused] = useState(false);
  const { started, events: received, data, recording, update } = useDiagnostics(id, paused);
  const [source, setSource] = useState(ALL);
  const [job, setJob] = useState(null);
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);

  // After a restart of the server, the same numbers mean other connections and jobs
  useEffect(() => {
    setSource(ALL);
    setJob(null);
  }, [started]);

  // Commands and labels only have a job, which belongs to a connection
  const connectionOf = new Map(
    received.filter(({ type }) => type === 'job').map((event) => [event.job, event.connection])
  );
  const events = received.map((event) => ({ ...event, connection: event.connection ?? connectionOf.get(event.job) }));
  const connections = [...new Set(events.map(({ connection }) => connection))].filter(Boolean);
  const isFromSource = SOURCES[source] ?? (({ connection }) => String(connection) === source);
  const shown = events
    .filter((event) => (job === null ? isFromSource(event) : event.job === job))
    .map((event) => ({ ...event, ...describeEvent(event) }))
    .filter(({ title, details }) => `${title} ${details}`.toLowerCase().includes(text.toLowerCase()))
    .reverse();

  // Shows the changes at once, and then what the server says
  const change = (action, failure, changes) => {
    update(changes);
    return attempt(action, failure).then(() => update());
  };

  const saveRecording = () =>
    change(async () => {
      const saved = await api.getRecording(id);
      download(new Blob([JSON.stringify(saved, null, 1)]), `${name}-recording`, 'json');
      await api.removeRecording(id);
    }, 'Recording not saved');

  const replay = async ({ target }) => {
    const [file] = target.files;
    target.value = ''; // so that the same file can be loaded again
    if (!file) return;
    setResult(null);
    await attempt(async () => {
      let saved;
      try {
        saved = JSON.parse(await file.text());
      } catch {
        throw new Error('This is not a recording of a printer');
      }
      const answer = await api.replay(saved);
      setResult(answer);
      if (answer.match) notify('The replay did the same', 'success');
    }, 'Not replayed');
  };

  return (
    <Panel
      title="Diagnostics"
      footer={
        <>
          <label className="btn btn-outline mr-auto cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-accent">
            <FileUp size={15} />
            Replay a recording
            <input type="file" className="sr-only" accept=".json" onChange={replay} />
          </label>
          {recording ? (
            <button type="button" onClick={saveRecording} className="btn btn-primary">
              <Square size={14} />
              Stop and save
            </button>
          ) : (
            <button
              type="button"
              onClick={() => change(() => api.startRecording(id, data), 'Not recording')}
              className="btn btn-outline"
            >
              <Circle size={14} className="text-bad" />
              Record
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Select
            aria-label="Source"
            value={job === null ? source : ALL}
            onChange={(value) => {
              setSource(value);
              setJob(null);
            }}
            options={[
              [ALL, 'Everything'],
              ...connections.map((connection) => [String(connection), `Connection ${connection}`]),
              [NO_CONNECTION, IS_DEMO ? 'No connection' : 'Not over TCP'],
            ]}
          />
          <Input
            aria-label="Search the events"
            placeholder="Search"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <button
            type="button"
            onClick={() => setPaused(!paused)}
            aria-pressed={paused}
            className="btn btn-icon"
            title={paused ? 'Show new events' : 'Pause the list'}
          >
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <button
            type="button"
            onClick={() => change(() => api.clearDiagnostics(id), 'Events not cleared', { events: [] })}
            className="btn btn-icon hover:text-bad"
            title="Clear the events"
          >
            <Trash2 size={16} />
          </button>
        </div>
        {!recording && (
          <Checkbox
            checked={data}
            onChange={(checked) => change(() => api.keepData(id, checked), 'Not changed', { data: checked })}
          >
            Include label data and replies, also in recordings
          </Checkbox>
        )}
        {recording && <RecordingState {...recording} />}
        {job !== null && (
          <button type="button" onClick={() => setJob(null)} className="btn btn-outline self-start">
            Only job {job}: show all
          </button>
        )}
        {result && <ReplayResult {...result} />}
      </div>

      {shown.length === 0 && (
        <p className="text-muted">
          {events.length ? 'No event matches.' : 'Print something, and see here what happens.'}
        </p>
      )}
      <ol aria-label="Events" className="divide-y divide-line text-xs">
        {shown.map((event) => (
          <Event key={event.seq} {...event} onJob={setJob} />
        ))}
      </ol>
    </Panel>
  );
}

function Event({ time, connection, job, direction, title, details, level, data, onJob }) {
  return (
    <li className="py-2">
      <div className="flex items-baseline gap-2">
        <time dateTime={time} className="flex-none font-mono text-muted">
          {timeOf(time)}
        </time>
        <span className={`min-w-0 font-medium ${COLORS[level] ?? ''}`}>
          {direction && <span className="mr-1 text-muted">{DIRECTIONS[direction]}</span>}
          {title}
        </span>
        <span className="ml-auto flex-none text-muted">
          {connection !== undefined && `#${connection} `}
          {job !== undefined && (
            <button type="button" onClick={() => onJob(job)} className="underline hover:text-ink" title="Only this job">
              job {job}
            </button>
          )}
        </span>
      </div>
      {details && <p className="mt-0.5 break-words text-muted">{details}</p>}
      {data && (
        <pre className="reply mt-1.5 max-h-32">{data.replaceAll('\x02', '<STX>').replaceAll('\x03', '<ETX>')}</pre>
      )}
    </li>
  );
}

function RecordingState({ events, redacted, full }) {
  return (
    <p role="status" className={redacted && !full ? 'text-muted' : 'text-warn'}>
      {full ? 'The recording has ended, because it is full.' : `Recording: ${events} events.`}{' '}
      {redacted
        ? 'Without label data. It shows what happened, but cannot be replayed.'
        : 'It contains all label data and replies. Only share it if they may be seen.'}
    </p>
  );
}

function ReplayResult({ match, mismatch, events }) {
  if (match) return <p className="text-ok">The replay did the same: {events} events compared.</p>;
  const { event, type, expected, actual } = mismatch;
  return (
    <div role="alert">
      <p className="mb-1.5 font-medium text-bad">
        The replay differs {event ? `at event ${event}` : 'by an event that was not recorded'} ({type})
      </p>
      <dl className="text-xs text-muted">
        <dt>Recorded</dt>
        <dd>
          <pre className="reply mb-1.5 max-h-32">{show(expected)}</pre>
        </dd>
        <dt>Now</dt>
        <dd>
          <pre className="reply max-h-32">{show(actual)}</pre>
        </dd>
      </dl>
    </div>
  );
}

const show = (value) => (value ? JSON.stringify(value, null, 1) : 'Nothing');

const timeOf = (time) => {
  const date = new Date(time);
  return `${date.toLocaleTimeString([], { hour12: false })}.${String(date.getMilliseconds()).padStart(3, '0')}`;
};

/** Asks the server for new events while the panel is open. */
function useDiagnostics(printerId, paused) {
  const [state, setState] = useState({ started: null, events: [], data: false, recording: null });
  const last = useRef({ started: null, seq: 0 }); // which events the page has
  const [round, setRound] = useState(0);

  useEffect(() => {
    let timer;
    let isOver = false;
    const load = async () => {
      try {
        let answer = await api.getDiagnostics(printerId, last.current.seq);
        // The server was started again, and counts events, jobs and connections from 1
        const isNew = answer.started !== last.current.started;
        if (isNew && last.current.seq) answer = await api.getDiagnostics(printerId, 0);
        if (isOver) return;
        const { started, events, data, recording } = answer;
        last.current = { started, seq: events.at(-1)?.seq ?? (isNew ? 0 : last.current.seq) };
        setState((before) => ({
          started,
          data,
          recording,
          events: isNew ? events : [...before.events, ...events].slice(-MAX_EVENTS),
        }));
      } catch {
        // ConnectionState shows that the server is gone
      }
      if (!isOver && !paused) timer = setTimeout(load, POLL_MS);
    };
    load();
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [printerId, paused, round]);

  // Without changes, it only asks the server
  const update = (changes) => {
    if (changes) setState((before) => ({ ...before, ...changes }));
    else setRound((number) => number + 1);
  };
  return { ...state, update };
}
