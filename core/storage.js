/**
 * The files of the printer: graphics (~DG, ~DY) and formats (^DF), which later labels recall.
 * They stay in memory until they are deleted or the emulator is restarted.
 */
const { RAM_KB, FLASH_BYTES_FREE } = require('./replies');

const DRIVES = ['R', 'E', 'B', 'A']; // in the order they are searched
const OBJECT_TYPES = { G: 'GRF', P: 'PNG', B: 'BMP', X: 'PCX', T: 'TTF', E: 'TTE' }; // of ~DY
const DATA = /^\^(?:F[DV]|SN)/i;

// ~DGR:LOGO.GRF,... Without a drive, drive is undefined.
function parsePath(text, defaultExtension) {
  const [, drive, name, extension] = /^\s*(?:([A-Z]):)?([^.,\s]*)(?:\.([^,\s]*))?/i.exec(text);
  return {
    drive: drive?.toUpperCase(),
    name: (name || 'UNKNOWN').toUpperCase(),
    extension: (extension || defaultExtension).toUpperCase(),
  };
}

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
  constructor() {
    this.files = new Map(); // 'R:LOGO.GRF' -> { drive, name, extension, size, zpl }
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

  get graphics() {
    return this.list('R', '*', 'GRF').length;
  }

  /**
   * Do what a format asks of the storage. Returns the rest of it as { zpl }, which then prints
   * the same without the storage: recalled formats are filled in, and recalled graphics precede it.
   * zpl is null for a format that was stored instead.
   * messages lists what was stored or deleted, and errors which files are missing.
   */
  process(zpl) {
    const messages = [];
    const errors = [];
    const unchanged = []; // not worth a message for a graphic that comes with every label
    const store = (command, path, extension, size, content) => {
      const file = parsePath(path, extension);
      file.drive ??= 'R';
      const key = `${file.drive}:${file.name}.${file.extension}`;
      const old = this.files.get(key);
      const text = content(key);
      if (old?.zpl === text) {
        unchanged.push({ command, message: `Already stored as ${key}` });
        return;
      }
      if (size > this.free(file.drive) + (old?.size ?? 0)) {
        errors.push(`${key} is not stored: drive ${file.drive}: is full`);
        return;
      }
      this.files.set(key, { ...file, size, zpl: text });
      messages.push({ command, message: `Stored as ${key}` });
    };

    let rest = zpl.replace(/~D([GY])([^,^~]*),([^^~]*)/gi, (_, kind, path, parameters) => {
      const isGraphic = kind.toUpperCase() === 'G';
      const values = parameters.split(',');
      const extension = isGraphic ? 'GRF' : (OBJECT_TYPES[values[1]?.trim().toUpperCase()] ?? 'GRF');
      const data = values.slice(isGraphic ? 2 : 4).join(',');
      const size = Math.max(parseInt(values[isGraphic ? 0 : 2], 10) || 0, Math.ceil(data.length / 2));
      store(`~D${kind.toUpperCase()}`, path, extension, size, (key) => {
        // ~DY names the type in a parameter of its own
        const target = isGraphic ? key : key.slice(0, key.lastIndexOf('.'));
        return `~D${kind.toUpperCase()}${target},${parameters.trimEnd()}`;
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
      store('^DF', path, 'ZPL', Buffer.byteLength(body), () => body);
      return { zpl: null, messages: [...messages, ...unchanged], errors };
    }
    if (!rest.trim()) return { zpl: null, messages: [...messages, ...unchanged], errors };

    rest = fillFields(this._recallFormats(rest, errors));
    const label = this._addGraphics(rest, errors);
    this._delete(rest, messages);
    return { zpl: label, messages, errors };
  }

  _find(path, extension) {
    const wanted = parsePath(path, extension);
    for (const drive of wanted.drive ? [wanted.drive] : DRIVES) {
      const key = `${drive}:${wanted.name}.${wanted.extension}`;
      if (this.files.has(key)) return { key, file: this.files.get(key) };
    }
    return { key: `${wanted.drive ? `${wanted.drive}:` : ''}${wanted.name}.${wanted.extension}` };
  }

  // A stored format can recall others. inside lists those that are being recalled.
  _recallFormats(zpl, errors, inside = []) {
    return zpl.replace(/\^XF([^^~]*)/gi, (_, path) => {
      const { key, file } = this._find(path, 'ZPL');
      if (!file) errors.push(`The format ${key} is not stored`);
      if (!file || inside.includes(key)) return '';
      const format = this._recallFormats(file.zpl, errors, [...inside, key]);
      return /\^FS\s*$/i.test(format) ? format : `${format}^FS`;
    });
  }

  _addGraphics(zpl, errors) {
    const graphics = new Set();
    const label = zpl.replace(/(\^(?:XG|IM|IL))([^,^~\s]*)/gi, (recall, command, path) => {
      const { key, file } = this._find(path, 'GRF');
      if (!file) {
        errors.push(`The graphic ${key} is not stored`);
        return recall;
      }
      graphics.add(file.zpl);
      return command + key;
    });
    return [...graphics, label].join('\n');
  }

  _delete(zpl, messages) {
    for (const [, command, parameters] of zpl.matchAll(/[\^~](ID|EG)([^^~]*)/gi)) {
      const isDelete = command.toUpperCase() === 'ID';
      const { drive = 'R', name, extension } = parsePath(isDelete ? parameters : 'R:*.GRF', 'GRF');
      const files = this.list(drive, name, extension).filter((file) => file !== FONT);
      const keys = files.map((file) => `${file.drive}:${file.name}.${file.extension}`);
      for (const key of keys) this.files.delete(key);
      messages.push({
        command: `^${command.toUpperCase()}${parameters.trim()}`,
        message: keys.length ? `Deleted ${keys.join(', ')}` : 'There is no such file',
      });
    }
  }
}

// The commands of a format, grouped by field. ^FS ends a field, and so does the next ^FO or ^FT.
function splitFields(zpl) {
  const commands = zpl.match(/^[^^~]+|\^F[DV][^^]*|[\^~][^^~]*/gi) ?? [];
  const groups = [[]];
  for (const command of commands) {
    const current = groups.at(-1);
    const hasContent = current.some((other) => DATA.test(other) || /^\^FN/i.test(other));
    if (/^\^XZ/i.test(command) || (hasContent && /^\^F[OT]/i.test(command))) groups.push([command]);
    else current.push(command);
    if (/^\^FS/i.test(command)) groups.push([]);
  }
  return groups;
}

/**
 * Merge the fields that have the same number (^FN). The first one with data fills those without,
 * and is then not printed itself, unless it has a position and comes before them.
 */
function fillFields(zpl) {
  if (!/\^FN/i.test(zpl)) return zpl;
  const fields = splitFields(zpl).map((commands, index) => {
    const number = commands.map((command) => /^\^FN\s*(\d*)/i.exec(command)).find(Boolean);
    return {
      index,
      number: number && Number(number[1]),
      hasData: commands.some((command) => DATA.test(command)),
      hasPosition: commands.some((command) => /^\^F[OT]/i.test(command)),
      commands: commands.filter((command) => !/^\^FN/i.test(command)),
    };
  });
  const isNumbered = ({ number }) => number !== undefined;
  const sources = new Map();
  for (const field of fields) {
    if (isNumbered(field) && field.hasData && !sources.has(field.number)) sources.set(field.number, field);
  }

  const used = new Set();
  const filled = fields.map((field) => {
    if (!isNumbered(field) || field.hasData) return field;
    const source = sources.get(field.number);
    if (source && (field.index < source.index || !source.hasPosition)) used.add(source);
    // ^FH and ^FC tell how to read the data
    // Without data, nothing is printed, not even an empty barcode
    if (!source) return { commands: field.commands.filter((command) => !/^\^B[^Y]/i.test(command)) };
    const data = source.commands.filter((command) => DATA.test(command) || /^\^F[HC]/i.test(command));
    const end = field.commands.length - (/^\^FS/i.test(field.commands.at(-1)) ? 1 : 0);
    return { commands: [...field.commands.slice(0, end), ...data, ...field.commands.slice(end)] };
  });
  return filled
    .filter((_, index) => !used.has(fields[index]))
    .flatMap(({ commands }) => commands)
    .join('');
}

module.exports = { Storage };
