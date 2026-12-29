import { useState } from 'react';
import { configurePrinter, refill } from './api';
import { attempt, useActivePrinter } from './store';

/**
 * Edits settings of the selected printer. Only what the user changed is saved, so that a change
 * made elsewhere in the meantime, such as a pause, is not undone. Another rollSize puts in a new roll.
 */
export function useSettingsForm(onSaved) {
  const printer = useActivePrinter();
  const [changes, setChanges] = useState({});

  return {
    printer,
    settings: { ...printer, ...changes },
    change: (key, value) => setChanges((current) => ({ ...current, [key]: value })),
    save: async () => {
      const { rollSize = printer.rollSize, ...settings } = changes;
      const saveAll = async () => {
        await configurePrinter(printer.id, settings);
        if (String(rollSize) !== String(printer.rollSize)) await refill(printer.id, rollSize);
      };
      if (await attempt(saveAll, 'Settings not saved')) onSaved();
    },
  };
}
