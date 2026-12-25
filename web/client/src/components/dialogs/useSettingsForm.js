import { useState } from 'react';
import { configurePrinter } from '../../api';
import { attempt, useActivePrinter } from '../../store';

/**
 * Edits settings of the selected printer. Only what the user changed is saved, so that a change
 * made elsewhere in the meantime, such as a pause, is not undone.
 */
export function useSettingsForm(onSaved) {
  const printer = useActivePrinter();
  const [changes, setChanges] = useState({});

  return {
    settings: { ...printer, ...changes },
    change: (key, value) => setChanges((current) => ({ ...current, [key]: value })),
    save: async () => {
      if (await attempt(() => configurePrinter(printer.id, changes), 'Settings not saved')) onSaved();
    },
  };
}
