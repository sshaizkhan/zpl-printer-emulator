/**
 * The size of the next label. It starts as the paper in the printer's settings. ZPL can change it with
 * ^PW (print width), ^LL (label length) and ^MN (kind of paper), until other ZPL or the settings do.
 * It also has the speed (^PR), the print mode (^MM) and the defaults (see label-defaults.js), because they count for the
 * labels that are sent after them. ^JU saves all of this for a reset, or puts it back.
 */
const { addDefaults, readDefaults } = require('./label-defaults');
const { isTruthy } = require('./faults');
const { DOTS, MAX_INCHES, dpi, followUnit, inchesToDots, labelSize } = require('./units');

const TOLERANCE = 0.02; // 1200 instead of 1218 dots is no mistake worth telling
const MEDIA_TYPES = { N: 'continuous', V: 'continuous', Y: 'gap/notch', W: 'gap/notch', A: 'gap/notch', M: 'mark' };
const SPEEDS = { A: '2', B: '3', C: '4', D: '6', E: '8' }; // inches per second
const SETTINGS = ['ezpl.media_type', 'media.printmode', 'media.speed']; // those of SGD that ZPL changes
const COMMANDS = /\^(PW|LL|MN|MU|MM|PR|FS|JU)([^^~]*)/gi;

/** The paper that is set for the printer, in dots. */
function paperDots(configs) {
  const { width, height } = labelSize(configs);
  return { width: inchesToDots(width, configs.density), height: inchesToDots(height, configs.density) };
}

// Rounded up to what labelSize() keeps, so that inchesToDots() gives the same number again
const toInches = (dots, density) => Math.ceil((dots / dpi(density)) * 1000 - 1e-6) / 1000;

class Media {
  // sgd has the kind of paper, as ezpl.media_type
  constructor(configs, sgd) {
    this.configs = configs;
    this.sgd = sgd;
    this.defaults = {}; // see label-defaults.js
    this.saved = null; // see save()
    this._reset();
  }

  /** What labels have set, for recall(). */
  save() {
    const { defaults, printWidth, length, lengthForAll, typeBefore, paper } = this;
    const values = Object.fromEntries(SETTINGS.map((name) => [name, this.sgd.get(name)]));
    this.saved = { defaults, printWidth, length, lengthForAll, typeBefore, paper, values };
  }

  /** Go back to what was saved, or without that and with isFactory to how it is at the start. */
  recall({ isFactory = false } = {}) {
    this.typeBefore = null;
    this._reset();
    this.defaults = {};
    this.sgd.reset(SETTINGS);
    if (isFactory || !this.saved) return;
    const { values, defaults, printWidth, length, lengthForAll, typeBefore, paper } = this.saved;
    Object.assign(this, { defaults, printWidth, length, lengthForAll, typeBefore, paper });
    for (const name of SETTINGS) this.sgd.values[name] = values[name] ?? this.sgd.values[name];
    this._checkPaper();
  }

  _reset() {
    if (this.typeBefore) this.sgd.set('ezpl.media_type', this.typeBefore);
    this.typeBefore = null; // the kind of paper before ^MN changed it
    this.printWidth = null; // dots, null while ZPL has not set it
    this.length = null;
    this.lengthForAll = false; // ^LL also counts on paper with separate labels
    this.warned = null;
  }

  // Other paper in the settings makes what ZPL has set obsolete
  _checkPaper() {
    const { density, width, height, unit } = this.configs;
    const paper = [density, width, height, unit].join();
    if (this.paper !== undefined && this.paper !== paper) this._reset();
    this.paper = paper;
  }

  /** What applies to a label that is sent now. */
  get current() {
    this._checkPaper();
    const { printWidth, length, lengthForAll, sgd } = this;
    return {
      printWidth,
      length,
      usesLength: lengthForAll || sgd.get('ezpl.media_type') === 'continuous',
      speed: Number(sgd.get('media.speed')),
      mode: sgd.get('media.printmode'),
      defaults: this.defaults,
    };
  }

  /**
   * Take over what a format sets. Returns:
   * - media: what applies to this format, for settingsFor()
   * - changes: what to tell about a format that only changes settings
   * - warnings: what to tell about a label, as [{ id, command, message }], see docs/check-findings.md
   */
  read(zpl) {
    this._checkPaper();
    const changes = [];
    const warnings = [];
    const start = zpl.search(/\^XA/i);
    const format = start < 0 ? '' : zpl.slice(start);
    let unit = DOTS;
    let afterField = false;
    let sent = null; // the last ^LL
    let late = null; // its length, if it comes too late for this label
    let { defaults } = this; // for this label, which has its own in its ZPL already
    let media = null; // once it is known what applies to this label
    let read = { position: 0, unit, afterField }; // how far the defaults of the format are read
    const readDefaultsUntil = (position) => {
      const part = format.slice(read.position, position);
      const result = readDefaults(part, this.defaults, this.configs.density, read);
      this.defaults = result.defaults;
      changes.push(...result.changes);
      read = { position, unit, afterField };
    };
    // Returns whether it changes
    const setValue = (name, value) => {
      const before = this.sgd.get(name);
      return this.sgd.set(name, value) && this.sgd.get(name) !== before;
    };

    for (const { 1: name, 2: parameters, index } of format.matchAll(COMMANDS)) {
      const [first, second = ''] = parameters.split(',').map((value) => value.trim().toUpperCase());
      const dots = Math.round(parseFloat(first) * unit.dots);
      switch (name.toUpperCase()) {
        case 'FS':
          afterField = true;
          break;
        case 'MU':
          unit = followUnit(parameters, this.configs.density, unit);
          break;
        case 'PW':
          if (!(dots >= 2)) break;
          this.printWidth = dots;
          changes.push({ command: `^PW${first}`, message: `The print width is now ${dots} dots` });
          break;
        case 'MN':
          if (!MEDIA_TYPES[first] || MEDIA_TYPES[first] === this.sgd.get('ezpl.media_type')) break;
          this.typeBefore ??= this.sgd.get('ezpl.media_type');
          this.sgd.set('ezpl.media_type', MEDIA_TYPES[first]);
          changes.push({ command: `^MN${first}`, message: `The paper is now ${MEDIA_TYPES[first]}` });
          break;
        case 'MM':
          if (setValue('media.printmode', first)) {
            const message = `The print mode is now ${this.sgd.get('media.printmode')}`;
            changes.push({ command: `^MM${first}`, message });
          }
          break;
        case 'PR':
          if (setValue('media.speed', SPEEDS[first] ?? first)) {
            const message = `The speed is now ${this.sgd.get('media.speed')} inches per second`;
            changes.push({ command: `^PR${first}`, message });
          }
          break;
        case 'LL':
          if (/^[YN]$/.test(second)) this.lengthForAll = second === 'Y';
          if (!(dots >= 1)) break;
          sent = { dots, command: `^LL${first}` };
          if (afterField) late = dots;
          else this.length = dots;
          break;
        case 'JU':
          if (!/^[AFRS]/.test(first)) break;
          readDefaultsUntil(index);
          if (first[0] === 'S') {
            this.save();
            this.saved.length = late ?? this.length;
            changes.push({ command: '^JUS', message: 'The settings are saved for a reset' });
            break;
          }
          if (afterField) media ??= { ...this.current, defaults };
          this.recall({ isFactory: first[0] !== 'R' });
          ({ defaults } = this);
          sent = late = null;
          changes.push({ command: `^JU${first[0]}`, message: 'The settings are as they were saved, or at the start' });
      }
    }
    media ??= { ...this.current, defaults };
    readDefaultsUntil(format.length);
    this.length = late ?? this.length;
    if (sent) {
      const unused = this._describeUnused(sent.dots);
      const message = unused ?? `The label length is now ${sent.dots} dots`;
      changes.push({ command: sent.command, message });
      if (unused) {
        if (this.warned !== sent.dots) warnings.push({ id: 'label_length_unused', command: sent.command, message });
      } else if (late && late !== media.length) {
        const message = 'It counts from the next label, because it comes after the first ^FS';
        warnings.push({ id: 'label_length_late', command: sent.command, message });
      }
      this.warned = unused ? sent.dots : null; // tell it once, not for every label
    }
    return { media, changes, warnings };
  }

  // Why a length does not count, or null
  _describeUnused(length) {
    if (isTruthy(this.configs.sizeFromZpl) || this.current.usesLength) return null;
    const { height } = paperDots(this.configs);
    if (Math.abs(length - height) <= height * TOLERANCE) return null;
    return `Not used: the paper has labels of ${height} dots. It counts on continuous paper (^MNN), or as ^LL${length},Y`;
  }

  /** The printer's settings with the size of a label. */
  settingsFor({ printWidth, length, usesLength } = this.current) {
    const { configs } = this;
    const fromZpl = isTruthy(configs.sizeFromZpl);
    const size = labelSize(configs);
    const inches = (dots, max) => Math.min(toInches(dots, configs.density), max);
    if (fromZpl && printWidth) size.width = inches(printWidth, MAX_INCHES.width);
    if ((fromZpl || usesLength) && length) size.height = inches(length, MAX_INCHES.height);
    return { ...configs, ...size, unit: '1' };
  }

  /** The same for an image, which is only as wide as what is printed. */
  imageSettingsFor(media) {
    const { width } = this.dotsFor(media);
    return { ...this.settingsFor(media), width: toInches(width, this.configs.density) };
  }

  /** The label with what earlier ones have set for it. */
  complete(zpl, { printWidth, defaults }) {
    const label = addDefaults(zpl, defaults, this.configs.density);
    const isWhole = !printWidth || printWidth === paperDots(this.configs).width; // the usual one, so nothing to write
    if (isWhole || /\^PW/i.test(zpl)) return label;
    return label.replace(/\^XA/i, `^XA^PW${printWidth}`);
  }

  /** The width and length of a label, in dots. */
  dotsFor(media) {
    const { width, height } = paperDots(this.settingsFor(media));
    return { width: Math.min(media.printWidth ?? width, width), height };
  }

  /** The width and length that the printer reports. */
  get dots() {
    return this.dotsFor(this.current);
  }

  /** A copy that can change without this one. */
  clone() {
    const { sgd, ...state } = this;
    return Object.assign(new Media(this.configs, sgd.clone()), state, { warned: null });
  }
}

module.exports = { Media, paperDots };
