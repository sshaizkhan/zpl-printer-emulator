import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SendHorizontal, SkipForward, Square, Terminal } from 'lucide-react';
import { print } from '../../api';
import { copyText } from '../../clipboard';
import { hangingLabels } from '../../hanging-labels';
import { IS_DEMO } from '../../is-demo';
import { attempt, NO_LABELS, useActivePrinter, useStore } from '../../store';
import LabelStage from '../printer/LabelStage';
import PlayedZpl from './PlayedZpl';
import Reply from './Reply';
import RichText from './RichText';
import useWatch from './useWatch';

/** One example: its ZPL to try, the reply and what it means, and the printer beside it. */
export default function Example({ example }) {
  const printer = useActivePrinter();
  const confirm = useStore((state) => state.confirm);
  // Only labels that a fault or a pause holds. The others are being printed.
  const waiting = useStore(({ printStatuses: { [printer.id]: status } }) =>
    status?.heldBy.length ? status.waiting : 0
  );
  const labels = useStore((state) => state.labels[printer.id] ?? NO_LABELS);
  const [earlier, setEarlier] = useState(() => new Set(labels.map(({ id }) => id))); // not from this example
  const torn = useStore((state) => state.torn[printer.id]);
  const [openedId, setOpenedId] = useState(null);
  const [zpl, setZpl] = useState(example.zpl);
  const [mark, setMark] = useState(null); // the part of the ZPL that a step is about
  const [reply, setReply] = useState(null); // null: nothing was sent yet
  const [sending, setSending] = useState(false);
  const hanging = hangingLabels(labels, torn).filter(({ id }) => !earlier.has(id));

  const send = async (text) => {
    setSending(true);
    try {
      setReply(await print(printer.id, text));
    } finally {
      setSending(false);
    }
  };
  const watch = useWatch(example, {
    onType: (text, part) => {
      setZpl(text);
      setMark(part);
    },
    onSend: send,
  });
  const playing = watch.step !== null;
  const step = example.steps[watch.step];

  // On a phone, the text and the printer are below each other: show the one where something happens
  const textRef = useRef(null);
  const printerRef = useRef(null);
  useEffect(() => {
    if (!step) return;
    const prints = example.printsLabels || step.set || step.send?.includes('^FD') || step.send?.startsWith('~P');
    (prints ? printerRef : textRef).current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [step]);

  const play = async () => {
    const question = `${waiting} waiting label${waiting === 1 ? '' : 's'} of this printer will be printed first. Go on?`;
    if (waiting > 0 && !(await confirm(question, 'Watch'))) return;
    setEarlier(new Set(labels.map(({ id }) => id)));
    setOpenedId(null);
    setReply(null);
    setZpl('');
    setMark(null);
    watch.play();
  };
  const run = () => !sending && !playing && zpl.trim() && attempt(() => send(zpl), 'Not sent');
  const terminalCommand = `printf '%s' '${zpl.replaceAll("'", "'\\''")}' | nc -w 1 ${location.hostname} ${printer.port}`;

  const partsRef = useRef(null);
  useEffect(() => {
    partsRef.current.querySelector('[data-pointed]')?.scrollIntoView({ block: 'nearest' });
  }, [step]);

  const editorHeight = example.printsLabels ? 'h-44' : 'h-24';

  return (
    <article aria-label={example.name} className="example">
      <header className="example-header border-b border-line bg-surface px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-baseline gap-x-3 text-lg leading-7">
            <code className="text-accent">{example.command}</code>
            {example.name}
          </h2>
          <p aria-live="polite" className={`example-text ${playing ? 'text-base font-medium text-ink' : 'text-muted'}`}>
            <RichText>{playing ? step.say : example.summary}</RichText>
          </p>
        </div>
        <div className="flex flex-none items-center gap-1">
          {playing ? (
            <>
              <span className="mr-2 tabular-nums text-muted">
                {watch.step + 1} / {example.steps.length}
              </span>
              <button onClick={watch.togglePaused} className="btn btn-icon" title={watch.paused ? 'Go on' : 'Pause'}>
                {watch.paused ? <Play size={16} /> : <Pause size={16} />}
              </button>
              <button onClick={watch.next} className="btn btn-icon" title="Next step">
                <SkipForward size={16} />
              </button>
              <button onClick={watch.stop} className="btn btn-icon" title="Stop">
                <Square size={16} />
              </button>
            </>
          ) : (
            <button onClick={play} className="btn btn-tinted">
              <Play size={16} />
              Watch
            </button>
          )}
        </div>
      </header>
      <div className="h-0.5 bg-line" aria-hidden="true">
        <div
          className="h-full bg-accent transition-[width] duration-500"
          style={{ width: `${playing ? ((watch.step + 1) / example.steps.length) * 100 : 0}%` }}
        />
      </div>

      <div className="example-body">
        <div className="example-text-column flex flex-col gap-5 bg-surface p-5">
          <section ref={textRef}>
            <div className="mb-2 flex items-center">
              <h3 className="mr-auto font-medium">ZPL</h3>
              <button
                onClick={() => setZpl(example.zpl)}
                disabled={playing || zpl === example.zpl}
                className="btn btn-icon"
                title="Back to the example"
              >
                <RotateCcw size={15} />
              </button>
              {!IS_DEMO && (
                <button
                  onClick={() => copyText(terminalCommand)}
                  disabled={playing}
                  className="btn btn-icon"
                  title="Copy as a terminal command"
                >
                  <Terminal size={16} />
                </button>
              )}
              <button
                onClick={run}
                disabled={!playing && (sending || !zpl.trim())}
                className={`btn btn-primary ml-1 ${playing && !sending ? 'opacity-60' : ''}`}
                title="Send the ZPL to the printer (Ctrl + Enter)"
              >
                <SendHorizontal size={16} />
                Run
              </button>
            </div>
            {playing ? (
              <PlayedZpl zpl={zpl} mark={mark} className={editorHeight} />
            ) : (
              <textarea
                aria-label="ZPL of the example"
                value={zpl}
                onChange={(event) => setZpl(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && (event.ctrlKey || event.metaKey) && run()}
                spellCheck={false}
                className={`field ${editorHeight}`}
              />
            )}
          </section>

          {!example.printsLabels && (
            <section>
              <h3 className="mb-2 font-medium">Reply</h3>
              <Reply text={reply} marks={(step?.point ?? []).map((key) => example.parts[key].at)} />
            </section>
          )}

          <section>
            <h3 className="mb-1 flex items-baseline gap-3 font-medium">
              What it means
              {example.format && <code className="min-w-0 break-all font-normal text-accent">{example.format}</code>}
            </h3>
            <dl ref={partsRef}>
              {Object.entries(example.parts).map(([key, { name, text }]) => (
                <div
                  key={key}
                  data-pointed={step?.point?.includes(key) || undefined}
                  className={`example-part ${step?.point?.includes(key) ? 'bg-accent/15 text-ink' : 'text-muted'}`}
                >
                  <dt className="font-medium text-ink">{name}</dt>
                  <dd>
                    <RichText>{text}</RichText>
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <p className="text-muted">
            <RichText>{example.when}</RichText>
          </p>
        </div>

        <div ref={printerRef} className="example-printer">
          <LabelStage
            hanging={hanging}
            opened={labels.find(({ id }) => id === openedId)}
            onOpen={setOpenedId}
            empty={<p className="mt-8 text-muted">Labels come out here.</p>}
          />
        </div>
      </div>
    </article>
  );
}
