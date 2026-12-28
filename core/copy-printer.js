/** Renders one copy of a label, lets it come out of the printer, and saves it. When that happens is up to the engine. */
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { advanceSerials } = require('./copies');
const { isTruthy } = require('./faults');
const { labelSize } = require('./render');
const { withoutFonts } = require('./storage');

const EXTENSIONS = { 1: 'png', 2: 'pdf', 3: 'raw' };

// Returns false if the file exists: other printers can save to the same folder
function writeNew(file, content) {
  try {
    fs.writeFileSync(file, content, { flag: 'wx' });
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}

/** The options are those of VirtualPrinter. */
class CopyPrinter {
  constructor({ configs, clock, commands, events, display, labelaryUrl, render, savePath }) {
    Object.assign(this, { configs, clock, commands, events, display, labelaryUrl, savePath });
    this.renderer = render;
    this.odometer = { labels: 0, inches: 0 }; // printed since the start
    this.finishFeeding = null; // ends the wait for a label that comes out of the printer
    this.numberedFolder = null; // where the numbers of the files are known
    this.removed = false;
  }

  get isSlow() {
    return isTruthy(this.configs.simulateSpeed);
  }

  /** Print the next copy of a job. Resolves to the ID of the label, or to null if none came out. */
  async print(job) {
    await job.ready;
    const zpl = advanceSerials(job.parts.join('\n'), Math.floor(job.printed / job.perSerial));
    const labelId = await this._print(zpl, job).catch((err) => console.error('Print error:', err));
    if (this.removed) return null;
    this.odometer.labels++;
    this.odometer.inches += labelSize(this.commands.media.settingsFor(job.media)).height;
    return labelId ?? null;
  }

  async render(zpl, settings, format, job) {
    const started = this.clock.now();
    const finish = (error) => this.events.trace('rendered', { job, ms: Math.round(this.clock.now() - started), error });
    try {
      const image = await this.renderer(zpl, settings, { format, labelaryUrl: this.labelaryUrl });
      finish();
      return image;
    } catch (err) {
      finish(err.message);
      throw err;
    }
  }

  /** A copy that is on its way out does not come out any more. */
  remove() {
    this.removed = true;
    this.finishFeeding?.();
  }

  // job remembers what was rendered last, because most copies are the same
  async _print(zpl, job) {
    const { media, sgd } = this.commands;
    const settings = media.settingsFor(job.media);
    const size = labelSize(settings);
    const speed = job.media.speed ?? sgd.get('media.speed'); // labels of an older version have none
    const label = { id: randomUUID(), queued: job.queued, started: this.clock.now() };
    const toRender = media.addPrintWidth(zpl, job.media);
    const draw = async (format) => {
      const { density, width, height, unit } = settings;
      const key = JSON.stringify([zpl, density, width, height, unit]);
      if (job.last?.key !== key) job.last = { key };
      job.last[format] ??= await this.render(toRender, settings, format, job.received);
      return job.last[format];
    };

    let image = null;
    if (this.display) {
      try {
        image = await draw('png');
      } catch (err) {
        if (!this.removed) this.events.error(err, job.received);
      }
    }
    await this._feed(size, speed, label.started);
    if (this.removed) return null;
    if (image || !this.display) this._tracePrinted(label, job, { zpl, image, ...size });
    if (image) this.events.emit('label', { ...label, zpl: withoutFonts(zpl), image, ...size });
    await this._saveLabel(zpl, image, settings, draw);
    return image || !this.display ? label.id : null;
  }

  // Resolves once a label is out of the printer that started at the given time
  _feed({ height }, speed, started) {
    const left = started + (height / speed) * 1000 - this.clock.now();
    if (!this.isSlow || this.removed || !(left > 0)) return null;
    return new Promise((resolve) => {
      const stopTimer = this.clock.after(left, resolve);
      this.finishFeeding = () => {
        stopTimer();
        resolve();
      };
    });
  }

  _tracePrinted({ id, queued, started }, { received: job, label, printed }, printout) {
    const waited = Math.round(started - queued);
    const took = Math.round(this.clock.now() - started);
    this.events.trace('printed', { job, label, copy: printed + 1, id, waited, took, ...printout });
  }

  // image is null if it could not be rendered, or was not needed until now
  async _saveLabel(zpl, image, settings, draw) {
    const extension = EXTENSIONS[settings.filetype];
    if (!isTruthy(settings.saveLabels) || !extension) return;
    if (this.display && !image && extension !== 'raw') return; // already reported
    try {
      let content = zpl;
      if (extension === 'png') content = image || (await draw('png'));
      if (extension === 'pdf') content = await draw('pdf');
      if (!this.removed) this._save(content, extension, settings.path);
    } catch (err) {
      this.events.emit('save-error', err);
    }
  }

  _save(content, extension, configuredPath) {
    const folder = configuredPath || this.savePath;
    if (!folder) throw new Error('No folder is set for saved labels');
    fs.mkdirSync(folder, { recursive: true });

    // Continue after files that are already there instead of overwriting them
    let last = parseInt(this.configs.counter, 10) || 0;
    if (this.numberedFolder !== folder) {
      for (const file of fs.readdirSync(folder)) {
        const match = /^LBL(\d+)\./.exec(file);
        if (match) last = Math.max(last, parseInt(match[1], 10));
      }
      this.numberedFolder = folder;
    }
    let fileName;
    do {
      last++;
      fileName = `LBL${String(last).padStart(6, '0')}.${extension}`;
    } while (!writeNew(path.join(folder, fileName), content));
    this.configs.counter = last;
    this.events.configChanged();
    this.events.emit('saved', { fileName, folder });
  }
}

module.exports = { CopyPrinter };
