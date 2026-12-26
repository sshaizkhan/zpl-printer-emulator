import { useEffect, useRef } from 'react';
import { tokenize } from '@core/designer/parse.mjs';

const MAX_COLORED = 60000; // characters, more would make typing slow

/** ZPL that can be edited, with the commands in color and the selected fields marked. ranges: [{ start, end }] */
export default function ZplEditor({ zpl, ranges, onChange, onCaret }) {
  const editor = useRef(null);
  const backdrop = useRef(null);
  const marked = useRef(null);
  const start = ranges[0]?.start;

  const follow = () => {
    backdrop.current.scrollTop = editor.current.scrollTop;
  };

  // Show what is selected on the canvas
  useEffect(() => {
    if (start === undefined || document.activeElement === editor.current) return;
    const { offsetTop, offsetHeight } = marked.current ?? {};
    const { scrollTop, clientHeight } = editor.current;
    if (offsetTop === undefined || (offsetTop >= scrollTop && offsetTop + offsetHeight <= scrollTop + clientHeight))
      return;
    editor.current.scrollTop = Math.max(offsetTop - clientHeight / 3, 0);
    follow();
  }, [start, zpl]);

  return (
    <div className="zpl-editor">
      <pre ref={backdrop} aria-hidden="true">
        <Colored zpl={zpl} ranges={ranges} marked={marked} />
        {'\n'}
      </pre>
      <textarea
        ref={editor}
        aria-label="ZPL of the label"
        value={zpl}
        spellCheck={false}
        onScroll={follow}
        onChange={(event) => onChange(event.target.value)}
        onSelect={({ target }) => document.activeElement === target && onCaret(target.selectionStart)}
      />
    </div>
  );
}

function Colored({ zpl, ranges, marked }) {
  const parts = [];
  let position = 0;
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const tokens = zpl.length > MAX_COLORED ? [] : tokenize(zpl);
  const color = (from, to) => {
    const colored = [];
    let at = from;
    for (const { start, end, name, code } of tokens) {
      if (start < from || start >= to) continue;
      colored.push(zpl.slice(at, start));
      const isComment = code === 'FX';
      colored.push(
        <span key={start} className={isComment ? 'text-muted' : 'text-accent'}>
          {zpl.slice(start, isComment ? end : start + name.length)}
        </span>
      );
      at = isComment ? end : start + name.length;
    }
    colored.push(zpl.slice(at, to));
    return colored;
  };
  sorted.forEach(({ start, end }, i) => {
    parts.push(<span key={`before ${start}`}>{color(position, start)}</span>);
    parts.push(
      <mark key={start} ref={i ? undefined : marked}>
        {color(start, end)}
      </mark>
    );
    position = end;
  });
  parts.push(<span key="end">{color(position, zpl.length)}</span>);
  return parts;
}
