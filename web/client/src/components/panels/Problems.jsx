import { AlertTriangle, CheckCircle, Info, XCircle } from 'lucide-react';

const ICONS = {
  error: [XCircle, 'text-bad'],
  warning: [AlertTriangle, 'text-warn'],
  info: [Info, 'text-muted'],
};

/** What is wrong with the ZPL. problems is null while that is not known. onSelect gets the clicked one. */
export default function Problems({ problems, onSelect }) {
  if (!problems) return null;
  if (!problems.length) {
    return (
      <p className="flex flex-none items-center gap-2 text-xs text-muted">
        <CheckCircle size={14} className="text-ok" />
        No mistakes found
      </p>
    );
  }
  return (
    <section aria-label="Problems" className="flex min-h-0 flex-none flex-col">
      <h3 className="mb-1 font-medium">
        {problems.length} {problems.length === 1 ? 'problem' : 'problems'}
      </h3>
      <ul className="-mx-2 max-h-52 overflow-y-auto">
        {problems.map((problem) => {
          const { severity, message, command, line, start } = problem;
          const [Icon, color] = ICONS[severity];
          return (
            <li key={`${start} ${message}`}>
              <button
                type="button"
                onClick={() => onSelect(problem)}
                title="Show it in the ZPL"
                className="flex w-full gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-sunken"
              >
                <Icon size={14} className={`mt-px flex-none ${color}`} aria-label={severity} />
                <span className="min-w-0 flex-1 break-words">
                  {command && <code className="mr-1.5 font-semibold">{command}</code>}
                  {message}
                </span>
                <span className="flex-none text-muted">line {line}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
