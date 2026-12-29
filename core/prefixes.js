/**
 * The characters that start commands and separate parameters. ^CC, ^CT and ^CD change them, until other ZPL
 * does. All other files only know the usual ones, because received ZPL is first written with those.
 */
const USUAL = Object.freeze({ CC: '^', CT: '~', CD: ',' });
const HEADERS = { GF: 4, DG: 3, DY: 5 }; // delimiters before the data of an image, which can contain commas
const BINARY = /^(?:GF\s*[BC]\s*,\s*(\d+)[^,]*,[^,]*,[^,]*,|DY[^,]*,\s*[BC]\s*,[^,]*,\s*(\d+)[^,]*,[^,]*,)/i; // gives the number of bytes
const CONTROL = { '\x02': '^XA', '\x03': '^XZ' }; // STX and ETX, which can be sent instead
const HAS_CONTROL = /[\x02\x03]/;
const HAS_BINARY = /[\^~](?:GF\s*[BC]|DY[^,^~]*,\s*[BC])/i;
const SGD = /(! U1\s+(?:getvar|setvar|do)\s+"[^"\r\n]*"(?:[ \t]+"[^"\r\n]*")?)/i;

const isEqual = (one, other) => Object.keys(USUAL).every((code) => one[code] === other[code]);
const isUsual = (characters) => isEqual(characters, USUAL);
const isSameState = (one, other) => isEqual(one.current, other.current) && isEqual(one.saved, other.saved);

// inserted: what was written in addition, from front to back. Returns a function that turns an offset into one without it
function undoInsertions(inserted) {
  const before = [0]; // how much was inserted before each of them
  for (const { length } of inserted) before.push(before.at(-1) + length);
  return (offset) => {
    let [low, high] = [0, inserted.length]; // how many of them are before the offset
    while (low < high) {
      const middle = (low + high) >> 1;
      if (inserted[middle].at < offset) low = middle + 1;
      else high = middle;
    }
    if (!low) return offset;
    const { at, length } = inserted[low - 1];
    return offset - before[low - 1] - Math.min(offset - at, length);
  };
}

// Where the first of these characters is from start on, or the end of the text
function findAny(characters, text, start) {
  let end = start;
  while (end < text.length && !characters.includes(text[end])) end++;
  return end;
}

// Where text ends that belongs to no other command
const findEnd = (prefixes, text, start) => findAny([...prefixes, ...Object.keys(CONTROL)], text, start);

/**
 * One text, written with the usual characters. isBytes: each character is a byte (latin1), so the data of images can be
 * written as hexadecimal digits instead. Nothing has to know binary data after that.
 */
class Translation {
  constructor(prefixes, isBytes) {
    this.prefixes = prefixes;
    this.isBytes = isBytes;
    this.zpl = '';
    this.inserted = []; // { at, length } of what is only in zpl
    this.hex = null; // the character of ^FH in this field
    this.beforeFormat = null; // the state of the prefixes at the ^XA of this format
    this.isFormatOver = false; // the last command was ^XZ
  }

  insert(text) {
    this.inserted.push({ at: this.zpl.length, length: text.length });
    this.zpl += text;
  }

  /** Write text. Pauses after each format, so that the prefixes can be put back before the rest is written. */
  *add(text) {
    for (let position = 0; position < text.length;) {
      const { CC, CT } = this.prefixes.current;
      if (CONTROL[text[position]]) {
        this.addControl(CONTROL[text[position++]]);
        if (this.isFormatOver) yield;
        continue;
      }
      const prefix = { [CT]: '~', [CC]: '^' }[text[position]];
      if (prefix) {
        position = this.addCommand(prefix, text, position + 1);
        if (this.isFormatOver) yield;
      } else {
        const end = findEnd([CC, CT], text, position);
        this.zpl += this.parameters(text.slice(position, end), 0);
        position = end;
      }
    }
  }

  // ^XA or ^XZ, which was sent as a single character
  addControl(command) {
    this.zpl += command[0];
    this.insert(command.slice(1));
    this.hex = null;
    this.isFormatOver = command === '^XZ';
    if (!this.isFormatOver) this.beforeFormat ??= this.prefixes.state;
  }

  // Returns where the command ends
  addCommand(prefix, text, start) {
    const { prefixes } = this;
    const { CC, CT } = prefixes.current;
    const [name] = /^(?:[A-Z][A-Z0-9@]?)?/i.exec(text.slice(start, start + 2));
    const code = name.toUpperCase();
    const from = start + name.length;
    const isData = prefix === '^' && /^F[DV]$/.test(code);
    const isComment = prefix + code === '^FX';
    const end = findEnd([CC, CT], text, from);
    this.isFormatOver = prefix + code === '^XZ';
    if (this.isFormatOver) {
      this.zpl += prefix + name;
      this.hex = null;
      return from; // what follows can have other prefixes, see formats()
    }
    if (prefix + code === '^XA') this.beforeFormat ??= prefixes.state;

    if (USUAL[code] && /[!-~]/.test(text[from] ?? '')) {
      prefixes.current = { ...prefixes.current, [code]: text[from] };
      this.zpl += prefix + name + USUAL[code];
      return from + 1;
    }
    if (code === 'JU' || prefix + code === '~JR') {
      const [action] = /^[A-Z]?/i.exec(code === 'JU' ? text.slice(from, from + 1) : '');
      prefixes.configure(code === 'JU' ? action.toUpperCase() : 'R');
      this.zpl += prefix + name + action;
      return from + action.length;
    }
    if (isData) {
      this.addData(prefix + name, text.slice(from, end));
      return end;
    }

    const escape = code === 'BX' ? '~' : null; // it can be a parameter of this one
    const parameters = this.parameters(text.slice(from, end), isComment ? 0 : (HEADERS[code] ?? Infinity), escape);
    const [header, ...bytes] = BINARY.exec(name + parameters) ?? [];
    if (header) {
      const binary = start + header.length;
      const binaryEnd = binary + Number(bytes.find(Boolean));
      this.addBinary(prefix + header, text.slice(binary, binaryEnd));
      return Math.min(binaryEnd, text.length);
    }
    this.zpl += prefix + name + parameters;
    if (code === 'FH') this.hex = parameters.trim()[0] ?? '_';
    if (/^(?:F[OST]|XA)$/.test(code)) this.hex = null;
    return end;
  }

  // Compressed data (C) keeps its letter, because nothing here can read it
  addBinary(header, data) {
    if (!this.isBytes) {
      this.zpl += header + data;
      return;
    }
    this.zpl += header.replace(/^(.GF\s*|.DY[^,]*,\s*)B/i, '$1A');
    if (data) this.inserted.push({ at: this.zpl.length, length: data.length });
    this.zpl += Buffer.from(data, 'latin1').toString('hex').toUpperCase();
  }

  // Characters that only mean something by default are written as hexadecimal codes
  addData(command, data) {
    const literals = this.prefixes.current.CT === '~' ? '^' : '^~';
    if (findAny(literals, data, 0) === data.length) {
      this.zpl += command + data;
      return;
    }
    const mark = this.hex ?? '_';
    if (!this.hex) this.insert('^FH');
    this.zpl += command;
    for (const character of data) {
      if (literals.includes(character) || (!this.hex && character === mark)) {
        this.zpl += mark;
        this.insert(character.charCodeAt(0).toString(16).toUpperCase());
      } else this.zpl += character;
    }
  }

  // Elsewhere, a space takes their place. delimiters is how many can follow.
  parameters(text, delimiters, kept) {
    const { current } = this.prefixes;
    if (isUsual(current)) return text;
    let left = delimiters;
    return text.replace(/\S/g, (character) => {
      if (character === kept) return character;
      if (character === current.CD && left > 0) {
        left--;
        return ',';
      }
      return character === '^' || character === '~' || (character === ',' && left > 0) ? ' ' : character;
    });
  }
}

class Prefixes {
  constructor() {
    this.current = USUAL;
    this.saved = USUAL; // by ^JUS
  }

  clone() {
    return Object.assign(new Prefixes(), this);
  }

  get state() {
    return { current: this.current, saved: this.saved };
  }

  get description() {
    const { CC, CT, CD } = this.current;
    return `Commands now start with ${CC} or ${CT}, and ${CD} separates parameters`;
  }

  startsCommand(text) {
    return [this.current.CC, this.current.CT].includes(text.trimStart()[0]);
  }

  // What ^JU does: save, recall, or go back to the factory settings. ~JR recalls too.
  configure(action) {
    if (action === 'S') this.saved = this.current;
    if (action === 'R') this.current = this.saved;
    if (action === 'F' || action === 'A') this.current = USUAL;
  }

  /**
   * Write ZPL with the usual characters, and remember the changes for what is sent next. ^CC/ becomes ^CC^, which
   * still ends the data before it. Returns { zpl, toOriginal }: toOriginal turns an offset in zpl into one in text.
   */
  normalize(text) {
    return this._write(text, {});
  }

  /** The same for bytes, as latin1, where binary images become hexadecimal ones. */
  normalizeBytes(bytes) {
    return this._write(bytes, { isBytes: true });
  }

  /**
   * The same for received bytes, as latin1, where binary images become hexadecimal ones. Ends with the first format that
   * changes the prefixes: what follows it can only be read once the printer has accepted that format or refused it.
   */
  readUntilChange(bytes) {
    return this._write(bytes, { isBytes: true, stopsAtChange: true });
  }

  _write(text, { isBytes = false, stopsAtChange = false }) {
    if (this._stays(text, isBytes)) return { zpl: text, toOriginal: (offset) => offset };
    const translation = new Translation(this, isBytes);
    const steps = this._translate(text, translation);
    while (!steps.next().done) {
      const { beforeFormat } = translation;
      if (stopsAtChange && beforeFormat && !isSameState(beforeFormat, this)) break;
      translation.beforeFormat = null;
    }
    return { zpl: translation.zpl, toOriginal: undoInsertions(translation.inserted) };
  }

  /**
   * Received bytes in parts, which end after a format: { zpl, undo }. Each one is only read when it is asked for. undo()
   * takes back what the format has changed, from its ^XA on, and then counts for the parts after it.
   * ZPL that cannot change anything is one part.
   */
  *formats(text) {
    if (this._stays(text, true)) {
      yield { zpl: text, undo() {} };
      return;
    }
    const translation = new Translation(this, true);
    const next = () => {
      const { zpl, beforeFormat } = translation;
      Object.assign(translation, { zpl: '', beforeFormat: null });
      return { zpl, undo: () => Object.assign(this, beforeFormat) };
    };
    const steps = this._translate(text, translation);
    while (!steps.next().done) yield next();
    yield next();
  }

  // Whether text has the usual characters, and leaves them as they are
  _stays(text, isBytes) {
    if (!isUsual(this.current) || !isUsual(this.saved) || /[\^~]C[CDT]/i.test(text)) return false;
    return !HAS_CONTROL.test(text) && !(isBytes && HAS_BINARY.test(text));
  }

  *_translate(text, translation) {
    for (const [i, part] of text.split(SGD).entries()) {
      // Set-Get-Do commands, at odd positions, have no prefix
      if (i % 2) translation.zpl += part;
      else yield* translation.add(part);
    }
  }
}

/** Whether there are images in binary form in this text. */
const hasBinary = (text) => HAS_BINARY.test(text);

module.exports = { Prefixes, hasBinary };
