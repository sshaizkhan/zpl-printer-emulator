/**
 * The files of the printer: graphics (~DG, ~DY), fonts (~DU, ~DY), labels saved as an image (^IS) and formats (^DF),
 * which later labels recall.
 * They stay until they are deleted. This only keeps them in memory: see kept for what must survive a restart.
 */
const { isComplete, readDownload, withoutRest } = require('./downloads');
const { fillFields } = require('./field-numbers');
const { isLabel } = require('./formats');
const { findDamage } = require('./image-data');
const { RAM_KB, FLASH_BYTES_FREE } = require('./replies');

const DRIVES = ['R', 'E', 'B', 'A']; // in the order they are searched
const OBJECT_TYPES = { G: 'GRF', P: 'PNG', B: 'BMP', X: 'PCX', T: 'TTF', E: 'TTE' }; // of ~DY

// What one label can recall with ^XF: formats, also those in others, and characters of them
const MAX_RECALLED = 1000;
const MAX_RECALLED_TEXT = 16_000_000;

// ~DGR:LOGO.GRF,... Without a drive, drive is undefined.
function parsePath(text, defaultExtension) {
  const [, drive, name, extension] = /^\s*(?:([A-Z]):)?([^.,\s]*)(?:\.([^,\s]*))?/i.exec(text);
  return {
    drive: drive?.toUpperCase(),
    name: (name || 'UNKNOWN').toUpperCase(),
    extension: (extension || defaultExtension).toUpperCase(),
  };
}

const keyOf = ({ drive, name, extension }) => `${drive}:${name}.${extension}`;

// Whether a file name matches a pattern with * and ?
function matches(pattern, text) {
  const expression = pattern
    .replace(/[^*?\w]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${expression}$`).test(text);
}

// The only font that is not built in. It takes no space from what is free.
const FONT = { drive: 'E', name: 'TT0003M_', extension: 'FNT', size: 169188 };

class Storage {
  /** files: those that were kept. onChange is called when what must be kept has changed. */
  constructor(files = [], onChange = () => {}) {
    // 'R:LOGO.GRF' -> { drive, name, extension, size, zpl }. An image has no zpl until its promise ready resolves.
    this.files = new Map(files.map((file) => [keyOf(file), file]));
    this.onChange = onChange;
    this.undo = null; // see attempt()
  }

  /**
   * Run a function that changes files, but only keep that if it returns true. It must not wait for anything, so nobody
   * sees the files in between.
   */
  attempt(run) {
    this.undo = { files: null, isChanged: false };
    let isKept = false;
    try {
      isKept = run();
    } finally {
      const { files, isChanged } = this.undo;
      this.undo = null;
      if (!isKept) this.files = files ?? this.files;
      else if (isChanged) this.onChange();
    }
  }

  /** The files that a printer still has after it was switched off: all but those in its RAM. */
  get kept() {
    return [...this.files.values()]
      .filter(({ drive, zpl }) => drive !== 'R' && zpl !== undefined)
      .map(({ drive, name, extension, size, zpl }) => ({ drive, name, extension, size, zpl }));
  }

  clone() {
    const copy = new Storage();
    copy.files = new Map(this.files);
    return copy;
  }

  /** The files on a drive. name and extension may contain * and ?. */
  list(drive, name = '*', extension = '*') {
    return [FONT, ...this.files.values()].filter(
      (file) => file.drive === drive && matches(name, file.name) && matches(extension, file.extension)
    );
  }

  free(drive) {
    if (!DRIVES.includes(drive)) return 0;
    const capacity = drive === 'R' ? RAM_KB.free * 1024 : FLASH_BYTES_FREE;
    const used = [...this.files.values()].filter((file) => file.drive === drive);
    return used.reduce((free, { size }) => free - size, capacity);
  }

  /** Delete all files of a drive. */
  clear(drive) {
    for (const file of [...this.files.values()].filter((each) => each.drive === drive)) this._remove(file);
  }

  get graphics() {
    return this.list('R', '*', 'GRF').length;
  }

  /**
   * Do what a format asks of the storage. charset: the parameters of the ^CI that counts at its start. Returns:
   * - zpl: the rest of it, with recalled formats filled in, or null for a format that was stored instead
   * - graphics: the files it recalls, see withGraphics()
   * - prints: whether it is a label to print
   * - images: the paths to store it at as an image, which is up to the caller, see addImage()
   * - messages: what was stored or deleted
   * - errors: which files are missing, as messages
   * - problems: the same as [{ id, message }], see docs/check-findings.md
   * - defines: the key of the format that it stores, or null
   * - formats: the keys of the stored formats it recalls, also those that these recall
   */
  process(zpl, charset) {
    const messages = [];
    const problems = [];
    const formats = new Set();
    let defines = null;
    const unchanged = []; // not worth a message for a graphic that comes with every label
    const store = (command, path, extension, size, content) => {
      const file = parsePath(path, extension);
      file.drive ??= 'R';
      const key = keyOf(file);
      const text = content(key);
      if (this.files.get(key)?.zpl === text) {
        unchanged.push({ command, message: `Already stored as ${key}` });
        return;
      }
      const error = this._add({ ...file, size, zpl: text });
      if (error) problems.push({ id: 'storage_full', message: error });
      else messages.push({ command, message: `Stored as ${key}` });
    };
    const finish = (result) => ({
      ...result,
      errors: problems.map(({ message }) => message),
      problems,
      defines,
      formats: [...formats],
    });
    const nothing = () =>
      finish({ zpl: null, graphics: [], prints: false, images: [], messages: [...messages, ...unchanged] });

    let rest = zpl.replace(/~D([GUY])([^,^~]*),([^^~]*)/gi, (all, kind, path, sentParameters) => {
      const type = kind.toUpperCase();
      const parameters = withoutRest(type, sentParameters);
      const {
        values,
        data = '',
        size: told,
      } = readDownload(type, parameters) ?? { values: parameters.split(','), size: 0 };
      const extension = { G: 'GRF', U: 'FNT' }[type] ?? OBJECT_TYPES[values[1]?.trim().toUpperCase()] ?? 'GRF';
      const problem = isComplete(type, parameters)
        ? findDamage(`~D${type}${path},${parameters}`)
        : 'Its data ends too early';
      if (problem) {
        const { drive = 'R', ...file } = parsePath(path, extension);
        problems.push({ id: 'file_damaged', message: `${keyOf({ drive, ...file })} is not stored. ${problem}` });
        return '';
      }
      const size = Math.max(told, Math.ceil(data.length / 2));
      store(`~D${type}`, path, extension, size, (key) => {
        // ~DY names the type in a parameter of its own
        const target = type === 'Y' ? key.slice(0, key.lastIndexOf('.')) : key;
        return `~D${type}${target},${parameters}`;
      });
      return '';
    });

    const [definition, path] = /\^DF([^^~]*)/i.exec(rest) ?? [];
    if (definition) {
      const start = rest.search(/\^XA/i) + 3;
      const format = rest
        .slice(start)
        .replace(definition, '')
        .replace(/^\s*\^FS/i, '');
      const body = format.replace(/\^XZ\s*$/i, '').trim();
      store('^DF', path, 'ZPL', Buffer.byteLength(body), (key) => {
        defines = key;
        return body;
      });
      return nothing();
    }
    if (!rest.trim()) return nothing();

    rest = fillFields(this._recallFormats(rest, problems, formats), charset);
    const { label, graphics } = this._recallGraphics(rest, problems);
    this._delete(rest, messages);
    const hasContent = isLabel(label);
    const images = hasContent ? [...label.matchAll(/\^IS([^,^~]*)/gi)].map(([, path]) => path) : [];
    const prints = hasContent && !/\^IS[^,^~]*,\s*N/i.test(label);
    return finish({ zpl: label, graphics, prints, images, messages });
  }

  /**
   * Store a label of width x height dots as an image. draw(key) resolves to the ~DG command for it.
   * It can be recalled right away: labels wait for it, see withGraphics().
   * Returns { error } if there is no room, or { key, ready }, where ready resolves to the error of draw(), if any.
   */
  addImage(path, { width, height }, draw) {
    const file = parsePath(path, 'GRF');
    file.drive ??= 'R';
    file.size = Math.ceil(width / 8) * height;
    const key = keyOf(file);
    const error = this._add(file);
    if (error) return { error };
    file.ready = draw(key).then(
      (zpl) => {
        file.zpl = zpl;
        if (this.files.get(key) === file) this._changed(file);
      },
      (err) => {
        if (this.files.get(key) === file) this._remove(file);
        return err;
      }
    );
    return { key, ready: file.ready };
  }

  // Returns why there is no room for a file, or null
  _add(file) {
    const key = keyOf(file);
    const { drive, size } = file;
    if (size > this.free(drive) + (this.files.get(key)?.size ?? 0)) {
      return `${key} is not stored: drive ${drive}: is full`;
    }
    this._beforeChange();
    this.files.set(key, file);
    if (file.zpl !== undefined) this._changed(file);
    return null;
  }

  _remove(file) {
    this._beforeChange();
    this.files.delete(keyOf(file));
    this._changed(file);
  }

  // Most formats change no files, so they are only copied now
  _beforeChange() {
    if (this.undo) this.undo.files ??= new Map(this.files);
  }

  _changed({ drive }) {
    if (drive === 'R') return;
    if (this.undo) this.undo.isChanged = true;
    else this.onChange();
  }

  _find(path, extension) {
    const wanted = parsePath(path, extension);
    for (const drive of wanted.drive ? [wanted.drive] : DRIVES) {
      const key = `${drive}:${wanted.name}.${wanted.extension}`;
      if (this.files.has(key)) return { key, file: this.files.get(key) };
    }
    return { key: `${wanted.drive ? `${wanted.drive}:` : ''}${wanted.name}.${wanted.extension}` };
  }

  // A stored format can recall others. inside lists those that are being recalled, and formats collects all.
  // left is how much more the label can recall: formats that each recall another one twice would double it every time.
  _recallFormats(zpl, problems, formats, inside = [], left = { formats: MAX_RECALLED, characters: MAX_RECALLED_TEXT }) {
    return zpl.replace(/\^XF([^^~]*)/gi, (_, path) => {
      if (left.isOver) return '';
      const { key, file } = this._find(path, 'ZPL');
      if (file) formats.add(key);
      else problems.push({ id: 'format_missing', message: `The format ${key} is not stored` });
      if (!file || inside.includes(key)) return '';
      left.formats--;
      left.characters -= file.zpl.length;
      if (left.formats < 0 || left.characters < 0) {
        left.isOver = true;
        const message = `The label recalls more than ${MAX_RECALLED} formats or ${MAX_RECALLED_TEXT / 1e6} MB of them`;
        problems.push({ id: 'formats_too_large', message });
        return '';
      }
      const format = this._recallFormats(file.zpl, problems, formats, [...inside, key], left);
      return /\^FS\s*$/i.test(format) ? format : `${format}^FS`;
    });
  }

  _recallGraphics(zpl, problems) {
    const graphics = new Set();
    const label = zpl.replace(/(\^(?:XG|IM|IL))([^,^~\s]*)/gi, (recall, command, path) => {
      const { key, file } = this._find(path, 'GRF');
      if (!file) {
        problems.push({ id: 'graphic_missing', message: `The graphic ${key} is not stored` });
        return recall;
      }
      graphics.add(file);
      return command + key;
    });
    for (const file of this.fontFilesOf(label)) graphics.add(file);
    return { label, graphics: [...graphics] };
  }

  /** The fonts that a label names with ^A@ and ^CW: [{ key, file }]. file is undefined for one that is not stored. */
  fontsOf(label) {
    const paths = [...label.matchAll(/\^(?:A@(?:[^,^~]*,){3}|CW[^,^~]*,)([^,^~]+)/gi)].map(([, path]) => path.trim());
    return paths
      .filter(Boolean)
      .map((path) => this._find(path, 'FNT'))
      .filter(({ key }) => !/^Z:/.test(key) && !key.includes(`${FONT.name}.`));
  }

  /** The files of the fonts that earlier labels have given a letter with ^CW. */
  fontFilesOf(zpl) {
    return this.fontsOf(zpl).flatMap(({ file }) => file ?? []);
  }

  _delete(zpl, messages) {
    for (const [, command, parameters] of zpl.matchAll(/[\^~](ID|EG|(?<=\^)JB(?=\s*[EBA]))([^^~]*)/gi)) {
      const wanted = { ID: parameters, EG: 'R:*.GRF', JB: `${parameters.trim()[0]}:*.*` }[command.toUpperCase()];
      const { drive = 'R', name, extension } = parsePath(wanted, 'GRF');
      const files = this.list(drive, name, extension).filter((file) => file !== FONT);
      const keys = files.map(keyOf);
      for (const file of files) this._remove(file);
      messages.push({
        command: `^${command.toUpperCase()}${parameters.trim()}`,
        message: keys.length ? `Deleted ${keys.join(', ')}` : 'There is no such file',
      });
    }
  }
}

/** The graphics that a label recalls, and then the label, so that they print the same without the storage. */
async function partsOf(zpl, graphics) {
  await Promise.all(graphics.map(({ ready }) => ready));
  const files = graphics.map((file) => file.zpl).filter(Boolean);
  // For Labelize, the data of a file only ends with the next command. Printers ignore text before the first one
  return files.length ? [...files, zpl.replace(/^[^^~]+/, '')] : [zpl];
}

/** The same as one text. */
const withGraphics = async (zpl, graphics) => (await partsOf(zpl, graphics)).join('\n');

/** A label without the fonts before it. They can have megabytes, and the printer still has them. */
const withoutFonts = (zpl) => zpl.replace(/~D(?:U[^,^~]*|Y[^,^~]*,[^,^~]*,\s*[TE]\s*),[^^~]*/gi, '');

module.exports = { Storage, partsOf, withGraphics, withoutFonts };
