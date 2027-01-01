import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { EXAMPLES, GROUPS } from '@core/examples/index.mjs';
import { useStore } from '../../store';
import Example from './Example';

const matches = (search, title, { command, name, summary }) =>
  search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => `${title} ${command} ${name} ${summary}`.toLowerCase().includes(word));

/** Shows what each command does, on the virtual printer. */
export default function ExamplesTab() {
  const exampleId = useStore((state) => state.exampleId);
  const selectExample = useStore((state) => state.selectExample);
  const [search, setSearch] = useState('');
  const listRef = useRef(null);
  useEffect(() => {
    listRef.current.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [exampleId]);
  const groups = GROUPS.map((group) => ({
    ...group,
    examples: group.examples.filter((example) => matches(search, group.title, example)),
  })).filter(({ examples }) => examples.length > 0);

  return (
    <div className="examples h-full">
      <div className="examples-layout">
        <nav aria-label="Examples" className="examples-list flex-col border-r border-line bg-surface">
          <label className="relative m-3 block">
            <Search size={15} className="absolute left-3 top-2.5 text-muted" />
            <input
              type="search"
              aria-label="Search the examples"
              placeholder="Search commands"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="field pl-9"
            />
          </label>
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
            {groups.map(({ title, examples }) => (
              <section key={title}>
                <h3 className="px-2 pb-1 pt-2 text-xs font-medium text-muted">{title}</h3>
                {examples.map(({ id, command, name }) => (
                  <button
                    key={id}
                    onClick={() => selectExample(id)}
                    aria-current={id === exampleId || undefined}
                    className={`block w-full rounded-lg px-2 py-1.5 text-left ${
                      id === exampleId ? 'bg-accent/10' : 'hover:bg-sunken'
                    }`}
                  >
                    <code className="block font-medium">{command}</code>
                    <span className="block text-xs text-muted">{name}</span>
                  </button>
                ))}
              </section>
            ))}
            {groups.length === 0 && <p className="px-2 py-1 text-muted">There is no example for this.</p>}
          </div>
        </nav>

        <select
          aria-label="Example"
          value={exampleId}
          onChange={(event) => selectExample(event.target.value)}
          className="examples-select field m-3 w-auto"
        >
          {GROUPS.map(({ title, examples }) => (
            <optgroup key={title} label={title}>
              {examples.map(({ id, command, name }) => (
                <option key={id} value={id}>
                  {command} {name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <Example key={exampleId} example={EXAMPLES.find(({ id }) => id === exampleId)} />
      </div>
    </div>
  );
}
