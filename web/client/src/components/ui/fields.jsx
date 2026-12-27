import { useState } from 'react';

export function Field({ label, className = '', children }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}

export function Input({ className = '', ...props }) {
  return <input className={`field ${className}`} {...props} />;
}

/** options: the values, or [value, label] pairs. onChange gets the value. */
export function Select({ options, onChange, ...props }) {
  return (
    <select className="field" onChange={(event) => onChange(event.target.value)} {...props}>
      {options.map((option) => {
        const [value, label] = Array.isArray(option) ? option : [option, option];
        return (
          <option key={value} value={value}>
            {label}
          </option>
        );
      })}
    </select>
  );
}

/** onChange gets the new state. */
export function Checkbox({ checked, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 py-1.5 leading-tight">
      <input
        type="checkbox"
        className="h-4 w-4 flex-none"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

/**
 * An input that applies each change, but keeps showing what the user types until it loses the
 * focus. The applied value can look different, e.g. "a, b" while the user is typing "a, b,".
 * With waits, it only applies what was typed when it loses the focus or Enter is pressed.
 */
export function DraftInput({ value, onChange, waits = false, ...props }) {
  const [draft, setDraft] = useState(null);
  const finish = () => {
    if (waits && draft !== null) onChange(draft);
    setDraft(null);
  };
  return (
    <Input
      {...props}
      value={draft ?? value}
      onChange={(event) => {
        setDraft(event.target.value);
        if (!waits) onChange(event.target.value);
      }}
      onBlur={finish}
      onKeyDown={(event) => event.key === 'Enter' && waits && finish()}
    />
  );
}
