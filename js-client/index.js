const fs = require('fs');
const path = require('path');

// The settings behind each fault. Some faults are reported by both ~HS and ~HQES.
const FAULTS = {
  paused: ['zplPrinterPaused'],
  paperOut: ['zplPaperOut', 'hqesMediaOut'],
  headOpen: ['zplHeadOpen', 'hqesHeadOpen'],
  ribbonOut: ['zplRibbonOut', 'hqesRibbonOut'],
  headTooHot: ['zplHeadTooHot', 'hqesPrintheadOverTemp'],
  motorTooHot: ['zplMotorOverheat', 'hqesMotorOverTemp'],
  cutterFault: ['zplCutterFault', 'hqesCutterFault'],
  paperJam: ['zplPaperJam'],
  rewindFault: ['zplRewindFault'],
  noReply: ['tcpNoReply'],
};

// Connection faults that have an amount instead of being on or off
const AMOUNTS = { delay: 'tcpDelay', dropAfter: 'tcpDropAfter' };
const FAULT_NAMES = [...Object.keys(FAULTS), ...Object.keys(AMOUNTS)];

const REPLY_MARGIN_MS = 10000; // how long the emulator may take on top of a requested wait
const REQUEST_MS = 30000; // of any other request

class ZplPrinterError extends Error {
  constructor(message, { status, details, cause } = {}) {
    super(message, { cause });
    this.name = 'ZplPrinterError';
    this.status = status; // HTTP status, if the emulator answered
    this.details = details; // what it answered
  }
}

const fromDataUrl = (url) => Buffer.from(url.split(',')[1], 'base64');
const list = (items) => items.map(({ type, data }) => `${type ?? 'any'} ${JSON.stringify(data)}`).join(', ');
const describe = ({ fields }) => list(fields) || 'no text or barcode';

function query(parameters) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined) search.set(name, value);
  }
  return `?${search}`;
}

class Label {
  constructor(printer, { id, zpl, fields, image, timestamp, width, height }) {
    this.id = id;
    this.zpl = zpl;
    this.fields = fields;
    this.width = width; // inches
    this.height = height;
    this.timestamp = new Date(timestamp);
    this.png = fromDataUrl(image);
    Object.defineProperty(this, 'printer', { value: printer }); // not shown when a label is logged
  }

  get texts() {
    return this.fields.filter(({ type }) => type === 'text').map(({ data }) => data);
  }

  get barcodes() {
    return this.fields.filter(({ type }) => type !== 'text').map(({ data }) => data);
  }

  /** What a barcode reader finds in the image: { barcodes, unread }. */
  scan() {
    return this.printer._request('GET', `/labels/${this.id}/scan`);
  }

  /**
   * Throws unless a barcode reader finds exactly these barcodes in the image, in any order. Each is its data, or
   * { type, data }. A barcode of the ZPL that cannot be read is an error too, unless the reader does not know its kind.
   */
  async matchBarcodes(expected) {
    const wanted = expected.map((item) => (typeof item === 'string' ? { data: item } : item));
    const result = await this.scan();
    const extra = [...result.barcodes];
    // Those with a type first, so that one without a type does not take their barcode
    const missing = [...wanted]
      .sort((a, b) => !a.type - !b.type)
      .filter(({ type, data }) => {
        const index = extra.findIndex((found) => found.data === data && (!type || found.type === type));
        if (index >= 0) extra.splice(index, 1);
        return index < 0;
      });
    const [unreadable, unsupported] = ['unreadable', 'unsupported'].map((reason) =>
      result.unread.filter((field) => field.reason === reason)
    );
    if (!missing.length && !extra.length && !unreadable.length) return;

    const lines = [
      'The barcodes on the label are not the expected ones',
      `Expected: ${list(wanted) || 'none'}`,
      `Read from the image: ${list(result.barcodes) || 'none'}`,
      `In the ZPL: ${list(this.fields.filter(({ type }) => type !== 'text')) || 'none'}`,
    ];
    if (unreadable.length) lines.push(`Cannot be read: ${list(unreadable)}`);
    if (unsupported.length) lines.push(`Of a kind that the reader does not know: ${list(unsupported)}`);
    throw new ZplPrinterError(lines.join('\n'), { details: result });
  }

  // Compare with a PNG file. tolerance is the percentage of pixels that may differ.
  async compare(png, { tolerance } = {}) {
    const result = await this.printer._request(
      'POST',
      `/labels/${this.id}/compare${query({ tolerance })}`,
      png,
      'image/png'
    );
    return { ...result, diff: result.diff && fromDataUrl(result.diff) };
  }

  /**
   * Throws unless the label looks like the reference image in file. The reference is created
   * if there is none, except on CI, and replaced if update is true or UPDATE_LABELS is set.
   */
  async matchReference(file, { tolerance, update = !!process.env.UPDATE_LABELS } = {}) {
    const exists = fs.existsSync(file);
    if (!exists && process.env.CI && !update) {
      throw new ZplPrinterError(`There is no reference image ${file}. Create it by running the test locally.`);
    }
    if (!exists || update) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, this.png);
      return;
    }

    const result = await this.compare(fs.readFileSync(file), { tolerance });
    const base = file.replace(/\.png$/i, '');
    const [actualFile, diffFile] = [`${base}.actual.png`, `${base}.diff.png`];
    for (const old of [actualFile, diffFile]) fs.rmSync(old, { force: true });
    if (result.match) return;

    fs.writeFileSync(actualFile, this.png);
    if (result.diff) fs.writeFileSync(diffFile, result.diff);
    const problem = result.diff
      ? `${result.differentPixels} pixels (${result.differentPercent.toFixed(3)}%) differ, see ${diffFile}`
      : `it is ${result.size} pixels instead of ${result.expectedSize}, see ${actualFile}`;
    throw new ZplPrinterError(`The label does not match ${file}: ${problem}`, { details: result });
  }
}

/** One printer of a running emulator: the first one, unless printerId is given. */
class ZplPrinter {
  // Not localhost: Node.js 18 only tries its first address, which can be ::1
  constructor(url = 'http://127.0.0.1:4000', { printerId, password } = {}) {
    if (!/^https?:\/\/./i.test(url))
      throw new TypeError(`The address must start with http:// or https://, not "${url}"`);
    this.url = url.replace(/\/+$/, '');
    this.printerId = printerId;
    Object.defineProperty(this, 'password', { value: password }); // not shown when a printer is logged
  }

  /** Add a printer with its own port and labels, and start it. Call remove() when done. */
  static async create(url, { name, password, ...settings } = {}) {
    const {
      printer: { id },
    } = await new ZplPrinter(url, { password })._call('POST', '/api/printers', { name });
    const printer = new ZplPrinter(url, { printerId: id, password });
    try {
      if (Object.keys(settings).length) await printer.configure(settings);
      await printer.start();
    } catch (err) {
      await printer.remove().catch(() => {});
      throw err;
    }
    return printer;
  }

  /** Wait until the emulator answers, for example while its container starts. */
  async ready({ timeout = 30000 } = {}) {
    const end = Date.now() + timeout;
    for (;;) {
      const left = Math.ceil(Math.max(end - Date.now(), 100)); // a server can accept a request, and stay silent
      try {
        await this._request('GET', '/config', undefined, undefined, Math.min(left, REQUEST_MS));
        return this;
      } catch (err) {
        if (err.status || Date.now() >= end) throw err; // it answers, or never will
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  /** Send ZPL over HTTP. Returns what the printer replied, '' if nothing. */
  async print(zpl) {
    return (await this._request('POST', '/print', zpl, 'text/plain')).response;
  }

  /** Find mistakes in ZPL without printing it, in the order of the ZPL. */
  async check(zpl) {
    return (await this._request('POST', '/check', zpl, 'text/plain')).problems;
  }

  /** Remove the printed labels. Labels held by a fault stay. */
  async clear() {
    await this._request('DELETE', '/labels');
  }

  /** The printed labels, oldest first. Filter by part of a text, or by the exact data of a barcode. */
  async labels({ text, barcode } = {}) {
    return this._labels(await this._request('GET', `/labels${query({ text, barcode })}`));
  }

  /** Wait until count labels match, and return all that do, oldest first. */
  async waitForLabels(count, { text, barcode, timeout = 10000 } = {}) {
    try {
      const ms = Math.round(timeout); // it can be the result of a division
      const path = `/labels/wait${query({ count, text, barcode, timeout: ms })}`;
      return this._labels(await this._request('GET', path, undefined, undefined, ms + REPLY_MARGIN_MS));
    } catch (err) {
      if (err.status !== 408) throw err;
      throw await this._explain(err, { text, barcode });
    }
  }

  /** Wait until a label matches, and return the newest that does. */
  async waitForLabel(options) {
    return (await this.waitForLabels(1, options)).at(-1);
  }

  /** How many labels a fault holds, and which: { waiting, heldBy, reason }. */
  status() {
    return this._request('GET', '/status');
  }

  /**
   * Set or clear faults, e.g. { paperOut: true } or { delay: 2000 }. Faults that are not named
   * stay as they are.
   */
  async setFaults(faults) {
    const settings = {};
    for (const [name, on] of Object.entries(faults)) {
      if (!FAULT_NAMES.includes(name)) {
        throw new TypeError(`Unknown fault "${name}". Known faults: ${FAULT_NAMES.join(', ')}`);
      }
      if (AMOUNTS[name]) settings[AMOUNTS[name]] = on || 0;
      else for (const key of FAULTS[name]) settings[key] = !!on;
    }
    await this.configure(settings);
  }

  /** Clear every fault. Labels that were held are printed. */
  async clearFaults() {
    await this.setFaults(Object.fromEntries(FAULT_NAMES.map((name) => [name, false])));
  }

  /** The settings, including the TCP port. */
  config() {
    return this._request('GET', '/config');
  }

  /** Change settings, e.g. { width: '2', height: '1' }. Returns all of them. */
  async configure(settings) {
    return (await this._request('POST', '/config', settings)).configs;
  }

  /** Accept connections on the TCP port. */
  async start() {
    await this._request('POST', '/tcp/start');
  }

  /** Refuse connections, as if the printer were switched off. */
  async stop() {
    await this._request('POST', '/tcp/stop');
  }

  /** Remove a printer that was made with create(). */
  async remove() {
    if (!this.printerId) throw new TypeError('Only a printer with an ID can be removed');
    await this._request('DELETE', '');
  }

  _labels(list) {
    return list.map((label) => new Label(this, label)).reverse(); // the API lists the newest first
  }

  // Say why no label came, so that a failing test can be understood from its message
  async _explain(err, { text, barcode }) {
    const { details } = err;
    const wanted = [
      text !== undefined && `text ${JSON.stringify(text)}`,
      barcode !== undefined && `barcode ${JSON.stringify(barcode)}`,
    ];
    const lines = [details.error];
    if (wanted.some(Boolean)) lines.push(`Expected: ${wanted.filter(Boolean).join(' and ')}`);
    if (details.reason) lines.push(`The printer does not print: ${details.reason}. Labels waiting: ${details.waiting}`);
    if (details.renderErrors.length) lines.push(`Not rendered: ${details.renderErrors.join('; ')}`);
    const printed = await this.labels().catch(() => []);
    lines.push(printed.length ? 'Printed:' : 'Nothing was printed');
    lines.push(...printed.map((label) => `- ${describe(label)}`));
    return new ZplPrinterError(lines.join('\n'), { status: err.status, details });
  }

  _request(method, path, ...rest) {
    const base = this.printerId ? `/api/printers/${encodeURIComponent(this.printerId)}` : '/api';
    return this._call(method, base + path, ...rest);
  }

  async _call(method, path, body, type = 'application/json', timeout = REQUEST_MS) {
    const headers = body === undefined ? {} : { 'Content-Type': type };
    // Unlike a bearer token, this can hold any character
    if (this.password) headers.Authorization = `Basic ${Buffer.from(`:${this.password}`).toString('base64')}`;
    let status;
    let text;
    try {
      const response = await fetch(this.url + path, {
        method,
        headers,
        body: type === 'application/json' && body !== undefined ? JSON.stringify(body) : body,
        signal: AbortSignal.timeout(timeout),
      });
      status = response.status;
      text = await response.text();
    } catch (err) {
      const reason = err.name === 'TimeoutError' ? `no answer after ${timeout} ms` : err.cause?.code || err.message;
      throw new ZplPrinterError(`Cannot reach the ZPL printer emulator at ${this.url}: ${reason}`, { cause: err });
    }
    let answer;
    try {
      answer = JSON.parse(text);
    } catch {
      throw new ZplPrinterError(
        `${this.url} is not a ZPL printer emulator, or an old version (${method} ${path} returned ${status})`,
        { status }
      );
    }
    if (status === 401) {
      const problem = this.password ? 'refuses the password' : 'needs a password. Pass it as the option "password"';
      throw new ZplPrinterError(`The ZPL printer emulator at ${this.url} ${problem}`, { status, details: answer });
    }
    if (status >= 400)
      throw new ZplPrinterError(answer.error || `${method} ${path} returned ${status}`, { status, details: answer });
    return answer;
  }
}

module.exports = { ZplPrinter, ZplPrinterError };
