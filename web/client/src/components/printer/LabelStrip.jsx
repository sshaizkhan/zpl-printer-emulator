import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const SPEED = 480; // pixels per second, about 5 inches per second for a 4 x 6 label
const MAX_FALLING = 6; // labels drawn while torn off paper falls. The others are out of sight.

const prefersStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The strip of labels that hangs out of the printer, newest first. A new label pushes the others down.
 * Labels taken from the end of the strip fall, because they were torn off or deleted.
 * onFeeding gets the number of labels that are not all the way out yet, and onFed how many pixels have come out.
 */
export default function LabelStrip({ labels, onOpen, onFeeding, onFed }) {
  const { stripRef, falling, onFallen, lastTorn } = useFeed(labels, onFeeding, onFed);

  return (
    <div className="strip-window">
      <div ref={stripRef} className="strip">
        {labels.map((label) => (
          <button
            key={label.id}
            data-label={label.id}
            onClick={() => onOpen(label)}
            title="Open this label"
            className="strip-part group"
          >
            <Paper label={label} className="group-hover:brightness-95" />
          </button>
        ))}
        {/* The end of the roll stays in the slot */}
        {labels.length === 0 && lastTorn && (
          <div aria-hidden="true" className="h-0 overflow-hidden">
            <Paper label={lastTorn} />
          </div>
        )}
      </div>

      {falling.map(({ id, labels: torn, top }) => (
        <div key={id} aria-hidden="true" className="absolute inset-x-0 flex justify-center" style={{ top }}>
          <div className="strip strip-torn origin-top-right animate-fall" onAnimationEnd={() => onFallen(id)}>
            {torn.map((label) => (
              <div key={label.id} className="strip-part">
                <Paper label={label} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A label that fits the stage. Its size is known before the image is decoded, so that it can be fed at once. */
export function Paper({ label, className = '' }) {
  const { image, width, height } = label;
  return (
    <img
      src={image}
      alt="Printed label"
      className={`paper ${className}`}
      style={{ '--ratio': width / height, '--inches': width }}
    />
  );
}

/** Moves the strip when labels are added to it or taken from it. */
function useFeed(labels, onFeeding, onFed) {
  const stripRef = useRef(null);
  const [falling, setFalling] = useState([]);
  const [lastTorn, setLastTorn] = useState(null);
  const feed = useRef({
    parts: null, // the strip as last drawn: label ID -> { label, top, height }
    inside: 0, // pixels of the strip that are still in the printer
    speed: 0,
    frame: 0,
    feeding: 0,
  }).current;

  const place = () => {
    stripRef.current.style.transform = feed.inside > 0 ? `translateY(${-feed.inside}px)` : '';
    const feeding = [...feed.parts.values()].filter(({ top }) => top < feed.inside).length;
    if (feeding !== feed.feeding) onFeeding((feed.feeding = feeding));
  };

  const stop = () => {
    cancelAnimationFrame(feed.frame);
    feed.frame = 0;
    feed.speed = 0;
  };

  const start = () => {
    if (feed.frame || feed.inside <= 0) return;
    let last = performance.now();
    const step = (now) => {
      const seconds = Math.min(Math.max(now - last, 0) / 1000, 0.1);
      last = now;
      // Faster when many labels wait, slower for the last few pixels
      const target = Math.min(Math.max(SPEED, feed.inside * 1.5), feed.inside * 12 + 40);
      feed.speed += (target - feed.speed) * Math.min(1, seconds * 14);
      const fed = Math.min(feed.inside, feed.speed * seconds);
      feed.inside -= fed;
      onFed(fed);
      place();
      if (feed.inside > 0) feed.frame = requestAnimationFrame(step);
      else stop();
    };
    feed.frame = requestAnimationFrame(step);
  };

  useLayoutEffect(() => {
    const before = feed.parts;
    const insideBefore = feed.inside;
    feed.parts = measure(stripRef.current, labels);

    if (before) {
      const still = prefersStill() || document.hidden;
      const added = [...feed.parts.values()].filter(({ label }) => !before.has(label.id));
      const removed = [...before.values()].filter(({ label }) => !feed.parts.has(label.id));

      for (const { top, height } of removed) feed.inside -= Math.min(Math.max(insideBefore - top, 0), height);
      for (const { height } of added) feed.inside += height;
      if (still) feed.inside = 0;

      // Not when labels were added: then the oldest one only fell off the history
      if (removed.length > 0 && added.length === 0 && !still) {
        const lastKept = [...before.keys()].findLastIndex((id) => feed.parts.has(id));
        const torn = [...before.values()].slice(lastKept + 1);
        if (torn.length > 0) {
          const fall = {
            id: torn[0].label.id,
            labels: torn.slice(0, MAX_FALLING).map(({ label }) => label),
            top: torn[0].top - insideBefore,
          };
          setFalling((current) => [...current, fall]);
          setLastTorn(torn[0].label);
        }
        closeGap(stripRef.current, before, feed.parts, insideBefore - feed.inside);
      }
    }
    if (feed.inside <= 0) {
      feed.inside = 0;
      stop();
    }
    place();
    start();
  }, [labels]);

  useEffect(() => {
    // The labels change their size with the stage
    const observer = new ResizeObserver(() => {
      const before = totalHeight(feed.parts);
      feed.parts = measure(
        stripRef.current,
        [...feed.parts.values()].map(({ label }) => label)
      );
      if (before > 0) feed.inside *= totalHeight(feed.parts) / before;
      place();
    });
    observer.observe(stripRef.current);
    // Browsers do not draw hidden pages, so do not make the user wait for it afterwards
    const finish = () => {
      if (!document.hidden) return;
      feed.inside = 0;
      stop();
      place();
      setFalling([]);
    };
    document.addEventListener('visibilitychange', finish);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', finish);
      stop();
      feed.feeding = 0;
      onFeeding(0);
    };
  }, []);

  const onFallen = (id) => setFalling((current) => current.filter((fall) => fall.id !== id));
  return { stripRef, falling, onFallen, lastTorn };
}

function measure(strip, labels) {
  return new Map(
    labels.map((label, i) => {
      const { offsetTop, offsetHeight } = strip.children[i];
      return [label.id, { label, top: offsetTop, height: offsetHeight }];
    })
  );
}

const totalHeight = (parts) => [...parts.values()].reduce((sum, { height }) => sum + height, 0);

/** Let the labels below a deleted one move up to where they belong now. */
function closeGap(strip, before, after, fedMeanwhile) {
  [...after.keys()].forEach((id, i) => {
    const distance = before.get(id).top - after.get(id).top - fedMeanwhile;
    if (Math.abs(distance) < 1) return;
    strip.children[i].animate([{ transform: `translateY(${distance}px)` }, { transform: 'none' }], {
      duration: 260,
      easing: 'ease-out',
    });
  });
}
