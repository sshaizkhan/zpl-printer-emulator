import { useEffect, useRef } from 'react';
import { findPart, replyLines } from '../../examples/reply';

/** The reply of the printer. marks are the parts to point at, see at in printer-commands.js. */
export default function Reply({ text, marks }) {
  const box = useRef(null);
  const lines = replyLines(text ?? '');

  useEffect(() => {
    const mark = box.current?.querySelector('mark');
    if (mark) box.current.scrollTop = mark.offsetTop - box.current.clientHeight / 2;
  });

  if (!text) {
    return (
      <p className="reply h-[88px] !text-[#8d96a0]">
        {text === null ? 'The answer of the printer appears here.' : 'The printer sent no reply.'}
      </p>
    );
  }
  return (
    <pre ref={box} className="reply relative h-[88px] resize-y">
      {lines.map((line, i) => (
        <div key={i}>{split(line, i, marks)}</div>
      ))}
    </pre>
  );
}

// Cut a line into plain text and marked parts
function split(line, lineNumber, marks) {
  const ranges = marks
    .map((at) => findPart(line, lineNumber, at))
    .filter(Boolean)
    .sort(([a], [b]) => a - b);
  const parts = [];
  let done = 0;
  for (const [start, end] of ranges) {
    parts.push(line.slice(done, start), <mark key={start}>{line.slice(start, end)}</mark>);
    done = end;
  }
  return [...parts, line.slice(done)];
}
