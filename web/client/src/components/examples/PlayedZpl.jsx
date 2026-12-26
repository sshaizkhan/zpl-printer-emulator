import { useEffect, useRef } from 'react';

/** The ZPL while an example plays. mark is the part that a step is about: { start, end } or null. */
export default function PlayedZpl({ zpl, mark, className }) {
  const box = useRef(null);

  useEffect(() => {
    const part = box.current.querySelector('mark');
    if (part) box.current.scrollTop = part.offsetTop - box.current.clientHeight / 2;
  }, [zpl, mark]);

  return (
    <pre ref={box} aria-label="ZPL of the example" className={`field relative overflow-auto ${className}`}>
      {mark ? (
        <>
          {zpl.slice(0, mark.start)}
          <mark>{zpl.slice(mark.start, mark.end)}</mark>
          {zpl.slice(mark.end)}
        </>
      ) : (
        zpl
      )}
    </pre>
  );
}
