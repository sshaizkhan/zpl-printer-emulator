/**
 * The characters that start commands and separate parameters. ^CC, ^CT and ^CD change them, until other ZPL
 * does. All other files only know the usual ones, because received ZPL is first written with those.
 */
const USUAL = Object.freeze({ CC: '^', CT: '~', CD: ',' });
const HEADERS = { GF: 4, DG: 3, DY: 5 }; // delimiters before the data of an image, which can contain commas
const BINARY = /^(?:GF[BC],(\d+),[^,]*,[^,]*,|DY[^,]*,[BC],[^,]*,(\d+),[^,]*,)/i; // gives the number of bytes
const SGD = /(! U1\s+(?:getvar|setvar|do)\s+"[^"\r\n]*"(?:[ \t]+"[^"\r\n]*")?)/i;

const isEqual = (one, other) => Object.keys(USUAL).every((code) => one[code] === other[code]);
const isUsual = (characters) => isEqual(characters, USUAL);
const isSameState = (one, other) => isEqual(one.current, other.current) && isEqual(one.saved, other.saved);

// Where the first of these characters is from start on, or the end of the text
function findAny(characters, text, start) {
  let end = start;
  while (end < text.length && !characters.includes(text[end])) end++;
  return end;
}

/** One text, written with the usual characters. */
class Translation {
  constructor(prefixes) {
    this.prefixes = prefixes;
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
      const prefix = { [CT]: '~', [CC]: '^' }[text[position]];
      if (prefix) {
        position = this.addCommand(prefix, text, position + 1);
        if (this.isFormatOver) yield;
      } else {
        const end = findAny([CC, CT], text, position);
        this.zpl += this.parameters(text.slice(position, end), 0);
        position = end;
      }
    }
  }

  // Returns where the command ends
  addCommand(prefix, text, start) {
    const { prefixes } = this;
    const { CC, CT } = prefixes.current;
    const [name] = /^(?:[A-Z][A-Z0-9@]?)?/i.exec(text.slice(start, start + 2));
    const code = name.toUpperCase();
    const from = start + name.length;
    const isData = prefix === '^' && /^F[DVX]$/.test(code);
    const end = findAny(isData ? [CC] : [CC, CT], text, from); // data and comments can contain a tilde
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
    if (isData && code !== 'FX') {
      this.addData(prefix + name, text.slice(from, end));
      return end;
    }

    const parameters = this.parameters(text.slice(from, end), isData ? 0 : (HEADERS[code] ?? Infinity));
    const [header, ...bytes] = BINARY.exec(name + parameters) ?? [];
    if (header) {
      const binary = start + header.length;
      const binaryEnd = binary + Number(bytes.find(Boolean));
      this.zpl += prefix + header + text.slice(binary, binaryEnd);
      return binaryEnd;
    }
    this.zpl += prefix + name + parameters;
    if (code === 'FH') this.hex = parameters.trim()[0] ?? '_';
    if (/^(?:F[OST]|XA)$/.test(code)) this.hex = null;
    return end;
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
  parameters(text, delimiters) {
    const { current } = this.prefixes;
    if (isUsual(current)) return text;
    let left = delimiters;
    return text.replace(/\S/g, (character) => {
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
    return this._write(text, false);
  }

  /**
   * The same up to the end of the first format that changes the prefixes. What follows it can only be read once the
   * printer has accepted that format or refused it.
   */
  normalizeUntilChange(text) {
    return this._write(text, true);
  }

  /** Whether other prefixes can count after text, also if any format in it is refused. */
  isChangedBy(text) {
    if (this._stays(text)) return false;
    const after = this.clone();
    const translation = new Translation(after);
    const steps = after._translate(text, translation);
    while (!steps.next().done) {
      const { beforeFormat } = translation;
      if (!isSameState(after, this) || (beforeFormat && !isSameState(beforeFormat, this))) return true;
      translation.beforeFormat = null;
    }
    return !isSameState(after, this);
  }

  _write(text, stopsAtChange) {
    if (this._stays(text)) return { zpl: text, toOriginal: (offset) => offset };
    const translation = new Translation(this);
    const steps = this._translate(text, translation);
    while (!steps.next().done) {
      const { beforeFormat } = translation;
      if (stopsAtChange && beforeFormat && !isSameState(beforeFormat, this)) break;
      translation.beforeFormat = null;
    }
    const { zpl, inserted } = translation;
    const toOriginal = (offset) =>
      inserted.reduce((result, { at, length }) => result - Math.min(Math.max(offset - at, 0), length), offset);
    return { zpl, toOriginal };
  }

  /**
   * The same in parts, which end after a format: { zpl, undo }. Each one is only read when it is asked for. undo()
   * takes back what the format has changed, from its ^XA on, and then counts for the parts after it.
   * ZPL that cannot change anything is one part.
   */
  *formats(text) {
    if (this._stays(text)) {
      yield { zpl: text, undo() {} };
      return;
    }
    const translation = new Translation(this);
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
  _stays(text) {
    return isUsual(this.current) && isUsual(this.saved) && !/[\^~]C[CDT]/i.test(text);
  }

  *_translate(text, translation) {
    for (const [i, part] of text.split(SGD).entries()) {
      // Set-Get-Do commands, at odd positions, have no prefix
      if (i % 2) translation.zpl += part;
      else yield* translation.add(part);
    }
  }
}

module.exports = { Prefixes };
