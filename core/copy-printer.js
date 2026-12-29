/** Renders one copy of a label, lets it come out of the printer, and saves it. When that happens is up to the engine. */
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { localTime } = require('./clock');
const { advanceSerials } = require('./copies');
const { isTruthy } = require('./faults');
const { fields } = require('./fields');
const { completePositions } = require('./render');
const { withoutFonts } = require('./storage');
const { labelSize } = require('./units');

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

const sentZpl = ({ parts, perSerial }, copy) => advanceSerials(parts.join('\n'), Math.floor((copy - 1) / perSerial));

/** The options are those of VirtualPrinter. */
class CopyPrinter {
  constructor({ configs, clock, commands, events, display, labelaryUrl, render, savePath }) {
    Object.assign(this, { configs, clock, commands, events, display, labelaryUrl, savePath });
    this.renderer = render;
    this.odometer = { labels: 0, inches: 0 }; // printed since the start
    this.active = null; // the copy that is being printed, see _begin()
    this.resumed = null; // progress of the first copy, if an earlier printer had started it
    this.finishFeeding = null; // ends the wait for a label that comes out of the printer
    this.numberedFolder = null; // where the numbers of the files are known
    this.removed = false;
  }

  get isSlow() {
    return isTruthy(this.configs.simulateSpeed);
  }

  /** Whether it is known what becomes of the active copy: it is out, or could not be rendered. */
  get isDecided() {
    return !!(this.active?.isOut || this.active?.hasFailed);
  }

  /** How far the active copy is, for another printer that goes on with it, or null. Times are in milliseconds. */
  get progress() {
    if (!this.active) return null;
    const { started, feedEnd, ...others } = this.active;
    const now = this.clock.now();
    return { ...others, elapsed: now - started, left: feedEnd === null ? null : feedEnd - now };
  }

  /** Print the next copy of a job. Resolves to the ID of the label, or to null if none came out. */
  async print(job) {
    await job.ready;
    const labelId = await this._print(sentZpl(job, job.printed + 1), job).catch((err) =>
      console.error('Print error:', err)
    );
    this.active = null;
    return this.removed ? null : (labelId ?? null);
  }

  /** Render again what an earlier printer had rendered for a job. size: that of its active copy */
  async prepare(job, size) {
    const settings = { ...this.commands.media.settingsFor(job.media), ...size };
    const zpl = this._complete(sentZpl(job, size ? job.printed + 1 : job.printed), job);
    await this._draw(job, zpl, settings, 'png', { isTold: true }).catch(() => {});
  }

  // With what earlier labels have set for it, so that it prints the same anywhere
  _complete(zpl, { media }) {
    return this.commands.media.complete(zpl, media);
  }

  /** onOmitted is told what render() leaves out. Otherwise, that is reported as an error of the job. */
  async render(zpl, settings, format, job, onOmitted = ({ message }) => this.events.error(new Error(message), job)) {
    const started = this.clock.now();
    const finish = (error) => this.events.trace('rendered', { job, ms: Math.round(this.clock.now() - started), error });
    try {
      const { labelaryUrl } = this;
      const image = await this.renderer(zpl, settings, { format, labelaryUrl, time: localTime(started), onOmitted });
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

  // The size, density and speed are those at the start, also if the settings change while the copy is on its way out
  _begin(job) {
    const { media, sgd } = this.commands;
    const before = this.resumed;
    this.resumed = null;
    const now = this.clock.now();
    const settings = media.settingsFor(job.media);
    const { density, unit } = settings;
    this.active = {
      size: { density, unit, ...labelSize(settings) },
      speed: job.media.speed ?? sgd.get('media.speed'), // labels of an older version have none
      hasFailed: false,
      isOut: false,
      ...before,
      started: now - (before?.elapsed ?? 0),
      feedEnd: typeof before?.left === 'number' ? now + before.left : null,
    };
    return { ...settings, ...this.active.size };
  }

  async _print(sent, job) {
    const zpl = this._complete(sent, job);
    const settings = this._begin(job);
    const { active } = this;
    const { width, height } = active.size;
    const label = { id: randomUUID(), queued: job.queued, started: active.started };
    if (active.isOut) return label.id; // an earlier printer has printed it, and was not done yet

    let image = null;
    if (this.display && !active.hasFailed) {
      try {
        image = await this._draw(job, zpl, settings, 'png');
        job.last.positioned ??= await completePositions(zpl, settings);
      } catch (err) {
        active.hasFailed = true;
        if (!this.removed) this.events.error(err, job.received, { label: job.label, copy: job.printed + 1 });
      }
    }
    await this._feed(active);
    if (this.removed) return null;
    const isPrinted = !this.display || image !== null;
    if (isPrinted) {
      active.isOut = true;
      this.odometer.labels++;
      this.odometer.inches += height;
      label.finished = this.clock.now(); // once, so that everybody tells the same time
      this._tracePrinted(label, job, { zpl: sent, image, width, height });
    }
    if (image) this.events.emit('label', { ...label, ...this._describe(zpl, settings, job), image, width, height });
    await this._saveLabel(job, zpl, image, settings);
    return isPrinted ? label.id : null;
  }

  _describe(zpl, { density }, { last }) {
    return {
      zpl: withoutFonts(zpl),
      density,
      fields: fields(
        withoutFonts(last.positioned),
        density,
        last.omitted.map(({ number }) => number)
      ),
    };
  }

  // job remembers what was rendered last, because most copies are the same. isTold: it was told what is left out
  async _draw(job, zpl, settings, format, { isTold = false } = {}) {
    const { density, width, height, unit } = settings;
    const key = JSON.stringify([zpl, density, width, height, unit]);
    if (job.last?.key !== key) job.last = { key, isTold, omitted: [] };
    const { last } = job;
    const onOmitted = (barcode) => last.omitted.push(barcode);
    last[format] ??= await this.render(zpl, settings, format, job.received, onOmitted);
    if (!last.isTold && !this.removed) {
      const copy = { label: job.label, copy: job.printed + 1, isPrinted: true };
      for (const { message } of last.omitted) this.events.error(new Error(message), job.received, copy);
    }
    last.isTold = true;
    return last[format];
  }

  // Resolves once the label is out of the printer
  _feed(active) {
    const now = this.clock.now();
    if (active.feedEnd === null && this.isSlow) {
      active.feedEnd = active.started + (active.size.height / active.speed) * 1000;
    }
    const left = active.feedEnd - now;
    if (active.feedEnd === null || this.removed || !(left > 0)) return null;
    return new Promise((resolve) => {
      const stopTimer = this.clock.after(left, resolve);
      this.finishFeeding = () => {
        stopTimer();
        resolve();
      };
    });
  }

  _tracePrinted({ id, queued, started, finished }, { received: job, label, printed }, printout) {
    const waited = Math.round(started - queued);
    const took = Math.round(finished - started);
    this.events.trace('printed', { job, label, copy: printed + 1, id, waited, took, ...printout });
  }

  // image is null if it could not be rendered, or was not needed until now
  async _saveLabel(job, zpl, image, settings) {
    const extension = EXTENSIONS[settings.filetype];
    if (!isTruthy(settings.saveLabels) || !extension) return;
    if (this.display && !image && extension !== 'raw') return; // already reported
    try {
      let content = zpl;
      if (extension === 'png') content = image || (await this._draw(job, zpl, settings, 'png'));
      if (extension === 'pdf') content = await this._draw(job, zpl, settings, 'pdf');
      if (!this.removed) this._save(content, extension, settings.path);
    } catch (err) {
      const { received, label, printed } = job;
      this.events.trace('not-saved', { job: received, label, copy: printed + 1, message: err.message });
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
