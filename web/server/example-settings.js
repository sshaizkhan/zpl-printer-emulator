const SIZE = ['width', 'height', 'unit'];

/**
 * The settings that examples change while pages play them. What they were before is remembered, and put back when the
 * last page that plays an example on the printer has ended it, or is gone. What somebody else changes meanwhile stays.
 * What ZPL has set for later labels is put back too, whoever has sent it, because nobody can tell that apart.
 */
class ExampleSettings {
  constructor() {
    // printer => { pages: those that play an example, before: the settings that they changed, zpl: what ZPL had set }
    this.changed = new Map();
  }

  /** Change settings of a printer until the example of a page ends. */
  async change(page, printer, changes) {
    if (!changes) throw new Error('There are no settings');
    if (!this.changed.has(printer)) {
      this.changed.set(printer, { pages: new Set(), before: {}, zpl: printer.zplSettings });
    }
    const { pages, before } = this.changed.get(printer);
    pages.add(page);
    await printer.configure(changes, (settings, current) => {
      for (const key of Object.keys(settings)) if (!(key in before)) before[key] = current[key];
    });
  }

  /** A page has ended its example, or is gone. */
  async end(page) {
    for (const [printer, { pages, before, zpl }] of this.changed) {
      if (!pages.delete(page) || pages.size) continue;
      try {
        await printer.restore(before);
        if (!pages.size) printer.restoreZplSettings(zpl);
      } finally {
        if (!pages.size) this.changed.delete(printer); // or else another example has started meanwhile
      }
    }
  }

  /** Somebody else has changed settings of a printer. current: all of them until now */
  keep(printer, settings, current) {
    const before = this.changed.get(printer)?.before ?? {};
    const keys = Object.keys(settings);
    // A length needs its unit, so with another one, the whole size stays
    const hasOtherUnit = 'unit' in before && String(before.unit) !== String(current.unit);
    if (hasOtherUnit && keys.some((key) => SIZE.includes(key))) keys.push(...SIZE);
    for (const key of keys) delete before[key];
  }

  /** The settings of a printer without what examples have changed. */
  before(printer) {
    return { ...printer.settings, ...this.changed.get(printer)?.before };
  }

  /** A printer was removed. */
  forget(printer) {
    this.changed.delete(printer);
  }
}

/** Let the page at a socket play examples, see docs/api.md. */
function playExamples(socket, printers) {
  const { examples } = printers;
  const reply = async (action, answer) => {
    let error;
    try {
      await action();
    } catch (err) {
      error = err.message;
    }
    if (typeof answer === 'function') answer({ error });
  };
  socket.on('example-settings', (printerId, changes, answer) =>
    reply(() => examples.change(socket.id, printers.get(printerId), changes), answer)
  );
  socket.on('example-end', (answer) => reply(() => examples.end(socket.id), answer));
  socket.on('disconnect', () => reply(() => examples.end(socket.id)));
}

module.exports = { ExampleSettings, playExamples };
