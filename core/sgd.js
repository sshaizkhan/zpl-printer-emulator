/**
 * Set-Get-Do: `! U1 getvar "name"`, `! U1 setvar "name" "value"` and `! U1 do "name" "value"`.
 * Values that are set are kept until the printer is restarted.
 */
const { isTruthy } = require('./faults');
const { RAM_KB, FLASH_BYTES_FREE, identity, hostIdentification, directory } = require('./replies');
const { dpi } = require('./units');

const PRINT_MODES = {
  T: 'tear off',
  P: 'peel off',
  R: 'rewind',
  A: 'applicator',
  C: 'cutter',
  D: 'delayed cut',
  F: 'rfid',
  L: 'linerless peel',
  U: 'linerless rewind',
  K: 'kiosk',
  V: 'linerless tear',
  S: 'stream',
};

const NUMBER = /^\d+(\.\d+)?$/;
const inRange = (min, max, digits) => (value) =>
  NUMBER.test(value) && value >= min && value <= max ? Number(value).toFixed(digits) : null;
// The same for a setting that can also be changed by a step, up to the ends of the range. stepOf returns null for others
const inSteps = (min, max, digits, stepOf) => (value, before) => {
  const step = stepOf(value);
  const next = step === null ? value : Math.min(Math.max(Number(before) + step, min), max).toFixed(digits);
  return inRange(min, max, digits)(next);
};
const oneOf =
  (...values) =>
  (value) =>
    values.includes(value.toLowerCase()) ? value.toLowerCase() : null;

// Settings that can be changed: the value at start, and what a new value becomes (null: refused), given the one before
const WRITABLE = {
  'device.friendly_name': [null, (value) => value],
  'device.location': ['', (value) => value.slice(0, 128)],
  // "zpl" is another name for "hybrid_xml_zpl"
  'device.languages': ['hybrid_xml_zpl', (value) => (/^(zpl|hybrid_xml_zpl)$/i.test(value) ? 'hybrid_xml_zpl' : null)],
  'ezpl.media_type': ['gap/notch', oneOf('continuous', 'gap/notch', 'mark')],
  'ezpl.print_method': ['thermal trans', oneOf('thermal trans', 'direct thermal')],
  'media.printmode': ['tear off', (value) => PRINT_MODES[value.toUpperCase()] || null],
  'media.speed': ['4', inSteps(2, 12, 0, (value) => ({ up: 1, down: -1 })[value.toLowerCase()] ?? null)],
  'print.tone': ['10.0', inSteps(0, 30, 1, (value) => (/^[+-]\d+(\.\d+)?$/.test(value) ? Number(value) : null))],
};

const READABLE = {
  'appl.name': ({ configs }) => identity(configs).firmware,
  'device.host_identification': ({ configs }) => hostIdentification(configs),
  'device.host_status': ({ hostStatus }) => hostStatus().join('\r\n'),
  'device.unique_id': ({ configs }) => identity(configs).serial,
  'ezpl.print_width': ({ dots }) => dots.width,
  'head.latch': ({ configs }) => (isTruthy(configs.zplHeadOpen) ? 'open' : 'ok'),
  'head.resolution.in_dpi': ({ configs }) => dpi(configs.density),
  'memory.flash_free': () => FLASH_BYTES_FREE,
  'memory.ram_free': ({ storage }) => storage.free('R'),
  'memory.ram_size': () => RAM_KB.total * 1024,
  'odometer.total_label_count': ({ odometer }) => odometer.labels,
  'odometer.total_print_length': ({ odometer: { inches } }) =>
    `${Math.round(inches)} INCHES, ${Math.round(inches * 2.54)} CENTIMETERS`,
  'zpl.label_length': ({ dots }) => dots.height,
};

class SgdSettings {
  constructor(configs) {
    this.configs = configs;
    this.values = {};
    this.reset();
  }

  /** Go back to the values at the start, for these settings. */
  reset(names = Object.keys(WRITABLE)) {
    for (const name of names) this.values[name] = WRITABLE[name][0];
  }

  clone() {
    const copy = new SgdSettings(this.configs);
    copy.values = { ...this.values };
    return copy;
  }

  // The value as text, or '?' when there is no such setting. printer is only needed for READABLE.
  get(name, printer) {
    if (Object.hasOwn(this.values, name)) return this.values[name] ?? identity(this.configs).serial;
    return Object.hasOwn(READABLE, name) ? String(READABLE[name]({ configs: this.configs, ...printer })) : '?';
  }

  // Returns false when the setting does not exist, is read-only, or refuses the value
  set(name, value) {
    const accepted = Object.hasOwn(WRITABLE, name) ? WRITABLE[name][1](value, this.values[name]) : null;
    if (accepted === null) return false;
    this.values[name] = accepted;
    return true;
  }

  // Runs one command line. Returns { response } or { message }, like ZplCommands.run().
  run(line, printer) {
    const [, verb, name, value] = /^! U1\s+(\w+)\s+"([^"]*)"(?:\s+"([^"]*)")?/i.exec(line);
    if (!/\s$/.test(line)) return { message: 'Ignored: it must end with a space or a new line' };
    if (verb.toLowerCase() === 'getvar') return { response: `"${this.get(name, printer)}"` };
    if (value === undefined) return { message: 'Ignored: it has no value' };
    if (verb.toLowerCase() === 'do' && name === 'file.dir') {
      return { response: directory(value, printer.storage) };
    }
    return {
      message: this.set(name, value)
        ? `${name} is now "${this.values[name]}"`
        : `Ignored: ${name} cannot be set to "${value}"`,
    };
  }
}

module.exports = { SgdSettings };
