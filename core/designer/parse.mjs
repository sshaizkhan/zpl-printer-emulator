/**
 * Reads the labels in ZPL for the designer. The ZPL itself is the design: a field knows where it stands in the
 * text, so that a change only touches the commands that it is about.
 */
import { UTF_8 } from '../hex.js';
import { CONTENT, endsAtPosition, groupFields, SETUP, tokenize as readTokens } from '../tokens.js';
import { BARCODES } from './barcodes.mjs';
import { breakLines, DEFAULT_HEX, needsHex, placeholders, QR_PREFIX, readData, writeData } from './data.mjs';
import { afterLabel, defaultSettings, follow, followAll, inUnit, isSame, unitOf } from './settings.mjs';

const RECALLS = /^(?:XG|IM|IL)$/;
const KEPT_SHIFT = /^(?:LS|LT|JM|PO|PM)$/; // move, turn or double a whole label, and those after it
const BETWEEN = /^(?:FX|DF|LL|LS|LT|MC|MD|MM|MN|MT|PM|PO|PQ|PR|PW|JM|JU|JZ|SD|PH|PP|PF|PS|LF|HT|FL|SE)$/;
const BARCODE = /^B(?!Y)[A-Z0-9]$/;
const FONT = /^(?:A@|CW)$/;
const DATA = /^(?:F[DV]|SN)$/;
const BLOCK = /^[FT]B$/;
const CODE_2D = /^B[07DFOQX]$/;
const MAX_RECALLED = { label: 5000, all: 50_000 }; // commands of the formats that labels recall. See also storage.js
/** What stands before and after the name of a variable. */
export const DELIMITERS = { open: '{{', close: '}}' };

const SHAPES = {
  GB: 'box',
  GC: 'circle',
  GE: 'ellipse',
  GD: 'diagonal',
  GF: 'image',
  XG: 'image',
  IM: 'image',
  GS: 'symbol',
};
const WITH_COLOR = { GB: 3, GC: 2, GD: 3, GE: 3 }; // the parameter that can be W for white

/** The commands: { code, name, parameters, text, start, end }. They end before a line break, but with their spaces. */
export function tokenize(zpl) {
  const commands = readTokens(zpl).filter(({ code }) => code);
  for (const token of commands) {
    const { length } = token.text.trimEnd();
    const lineEnd = token.text.slice(length).search(/[\r\n]/);
    if (lineEnd < 0) continue;
    token.text = token.text.slice(0, length + lineEnd);
    token.end = token.start + token.text.length;
    token.parameters = token.text.slice(token.name.length);
  }
  return commands;
}

/** The parameters of a token, or of the last one with this code. */
export const parametersOf = (tokens, code) =>
  tokens
    .findLast((token) => token.code === code)
    ?.parameters.replace(/[\r\n]/g, '')
    .split(',')
    .map((value) => value.trim()) ?? [];

/**
 * The numbers of a command in dots, or NaN where it has none. Only for commands whose parameters are lengths, which
 * depend on the ^MU before them.
 */
export const lengthsOf = (tokens, code) => {
  const unit = tokens.findLast((token) => token.code === code)?.unit;
  return parametersOf(tokens, code).map((value) => Math.round(parseFloat(value) * unit));
};

/** The number of the group in a comment such as ^FXgroup 1, or null. See groups.mjs. */
export function groupIn({ code, parameters }) {
  const [, number] = (code === 'FX' && /^\s*group (\d+)\s*$/i.exec(parameters)) || [];
  return number ? Number(number) : null;
}

// ^FN1"Name": the number of a field, and what to ask for. It is open when it has no data of its own.
function slotOf(tokens) {
  const token = tokens.findLast(({ code }) => code === 'FN');
  if (!token) return null;
  const [, number, prompt = ''] = /^\s*(\d*)\s*(?:"([^"]*))?/.exec(token.parameters);
  return { number: Number(number), prompt, isOpen: !tokens.some(({ code }) => DATA.test(code)), source: null };
}

function kindOf(tokens) {
  const has = (test) => tokens.find(({ code }) => test.test(code))?.code;
  const shape = has(/^(?:G[BCDEFS]|XG|IM)$/);
  if (shape) return SHAPES[shape];
  if (has(BARCODE)) return 'barcode';
  return has(/^(?:F[DVN]|SN)$/) ? 'text' : 'other';
}

/** Whether a field is a text box (^FB, ^TB), where \\& starts a new line. */
export const isBlock = (tokens) => tokens.some(({ code }) => BLOCK.test(code));

/** Whether a command is about the whole label, wherever it stands in it. */
export const isForLabel = ({ code }) => BETWEEN.test(code) && code !== 'FX';

/** What a line break is in a field: \\& in a text box, and the characters in a 2D code. Elsewhere it is a space. */
export function lineBreakOf(tokens) {
  if (tokens.some(({ code }) => CODE_2D.test(code))) return '\r\n';
  return isBlock(tokens) ? '\\&' : ' ';
}

const CODE_128_START = /^>[9:;]/;
const modeOf = (tokens) => parametersOf(tokens, 'BC')[5]?.[0]?.toUpperCase() ?? 'N';
// Whether a ^BC prints > as it is
function isPlain128(tokens) {
  const data = tokens.findLast(({ code }) => DATA.test(code))?.parameters ?? '';
  return /[AU]/.test(modeOf(tokens)) && !CODE_128_START.test(data.trimStart());
}

// The character that starts a code in a ^BX, if any
function escapeOfDataMatrix(tokens) {
  const values = parametersOf(tokens, 'BX');
  return values[2] === '200' ? values[6]?.[0] : undefined;
}

/**
 * A value as the data of a field, so that it is printed as it is: > starts a code in Code 128, \\ does in ^FB and
 * PDF417, < in ^TB, and ^BX names its own character for that. In the modes A and U of Code 128, that is only so in data
 * with a start code.
 */
export function escapeValue(tokens, value) {
  const barcode = tokens.findLast(({ code }) => BARCODE.test(code));
  if (barcode?.code === 'BC') return isPlain128(tokens) ? value : value.replaceAll('>', '>0');
  if (barcode?.code === 'BX') {
    const escape = escapeOfDataMatrix(tokens);
    return escape ? value.replaceAll(escape, () => escape + escape) : value;
  }
  if (barcode?.code === 'B7') return value.replaceAll('\\', '\\\\');
  if (barcode) return value;
  if (tokens.some(({ code }) => code === 'FB')) return value.replaceAll('\\', '\\\\');
  return tokens.some(({ code }) => code === 'TB') ? value.replaceAll('<', '<<>') : value;
}

/**
 * The other way round: { value, hasCodes } for data. value has no codes that escapeValue() writes, and no start code of
 * Code 128. hasCodes tells that others are left, such as FNC1, which a value cannot have.
 */
export function unescapeValue(tokens, data) {
  const barcode = tokens.findLast(({ code }) => BARCODE.test(code))?.code;
  if (barcode === 'B7')
    return { value: data.replace(/\\([^])/g, (_, next) => (next === '&' ? '\n' : next)), hasCodes: false };
  const has = (block) => !barcode && tokens.some(({ code }) => code === block);
  const is128 = barcode === 'BC' && !isPlain128(tokens);
  const text = is128 ? data.replace(CODE_128_START, '') : data;
  const escape = barcode === 'BX' && escapeOfDataMatrix(tokens);
  let value = text;
  if (is128) value = text.replaceAll('>0', '>');
  else if (escape) value = text.replaceAll(escape + escape, () => escape);
  else if (has('FB')) value = text.replaceAll('\\\\', '\\');
  else if (has('TB')) value = text.replaceAll('<<>', '<');
  return { value, hasCodes: escapeValue(tokens, value) !== text };
}

/** How the codes of a field are read: the number of its ^CI, and whether they are UTF-8, as the bytes of a barcode are. */
export function encodingOf({ tokens, settings }) {
  const charset = parseInt(settings.CI[0]) || 0;
  return { charset, isUtf8: charset === UTF_8 || tokens.some(({ code }) => BARCODE.test(code)) };
}

/** The data of a field as [{ text, written }], see readData(). A counter only has its first value. */
export function charactersOf({ tokens, settings }, delimiters = DELIMITERS) {
  const token = tokens.findLast(({ code }) => DATA.test(code));
  const hex = tokens.findLast(({ code }) => code === 'FH');
  const text = token?.parameters.replace(/[\r\n]/g, '') ?? '';
  const data = token?.code === 'SN' ? text.split(',')[0] : text;
  return readData(data, { hex, delimiters, ...encodingOf({ tokens, settings }) });
}

/** The data of a field without the codes of ^FH. */
export const dataOf = (field, delimiters) =>
  charactersOf(field, delimiters)
    .map(({ text }) => text)
    .join('');

/** Whether a field recalls a stored format. */
export const isRecall = ({ tokens }) => tokens.some(({ code }) => code === 'XF');

/** The barcode command of a field, or undefined. */
export const barcodeOf = (field) => field.tokens.findLast(({ code }) => BARCODE.test(code));

/** The error correction of a QR code: H, Q, M or L. That in its data counts more than that of ^BQ. */
export const correctionOf = (field) =>
  (QR_PREFIX.exec(dataOf(field))?.[1] || parametersOf(field.tokens, 'BQ')[3] || 'Q').toUpperCase();

// The name of a stored format, without its drive
const nameIn = (tokens, code) =>
  (parametersOf(tokens, code)[0] ?? '').replace(/^\w:/, '').replace(/\..*$/, '').toUpperCase();

// The labels that store what these commands recall (^XF), each after those that it recalls itself. formats are the labels
// by name. Which one of the same name counts is up to the printer.
const recalledBy = (tokens, formats) => [
  ...new Set(
    tokens
      .filter(({ code }) => code === 'XF')
      .flatMap((token) => formats.get(nameIn([token], 'XF')) ?? [])
      .flatMap((label) => [...label.recalled, label])
  ),
];

// Gives a ^XF the commands of its formats as sets, but not if there are too many with those that they recall. left is how
// many more the label and all of the ZPL can have
function recallSettings(token, recalled, left) {
  const sets = recalled.flatMap((format) => format.tokens);
  const count = sets.reduce((sum, { setCount = 1 }) => sum + setCount, 1);
  const fits = count <= left.label && count <= left.all;
  Object.assign(token, fits ? { sets, setCount: count } : { sets: [], setCount: 1 });
  if (!fits) return;
  left.label -= count;
  left.all -= count;
}

// The commands that a stored format has for what comes after it, also those of the formats that it recalls
const settingsIn = (tokens) =>
  tokens.flatMap((token) => (token.sets ? settingsIn(token.sets) : token)).filter(({ code }) => SETUP.test(code));

// The commands of a stored format without those that move or turn the whole label, as for all pieces
const formatText = ({ tokens }) =>
  `^XA${tokens
    .filter(({ code }) => code === 'DF' || !BETWEEN.test(code))
    .map(({ text }) => text)
    .join('')}^XZ\n`;

// What a label gives to a stored format that is drawn on its own. A printer prints a value that no format uses, which
// must not happen when another one uses it, or when it is drawn as a field of its own. So a field outside takes it.
const givenText = (values, isOnly) =>
  values
    .map(({ tokens, slot, valueOf }) => {
      const isOwn = valueOf === null;
      const own = tokens.filter(({ code }) => code !== 'FS' && !BETWEEN.test(code) && !(isOwn && /^F[OT]$/.test(code)));
      return `${isOnly && !isOwn ? '' : `^FO32000,32000^FN${slot.number}^FS`}${own.map(({ text }) => text).join('')}^FS`;
    })
    .join('');

// The numbered fields before one with ^FE, which can have their data in its own. They are not on the label here
function sourcesOf(field, values) {
  if (!field.tokens.some(({ code }) => code === 'FE')) return [];
  const sources = values.filter(({ index }) => index < field.index);
  return sources.flatMap(({ tokens }) => [
    '^FO32000,32000',
    ...tokens.filter(({ code }) => /^F[EHN]$/.test(code) || DATA.test(code)).map(({ text }) => text),
    '^FS',
  ]);
}

// The ZPL that prints one field on its own. What is white or reversed is black here, the canvas colors it. label has
// the formats that a ^XF recalls, and the values for them.
function pieceOf(field, setup, stored, { recalled = [], fields = [] } = {}) {
  if (field.valueOf !== null) return '';
  const values = fields.filter(({ slot }) => slot && !slot.isOpen);
  const used = [...field.tokens, ...recalled.flatMap(({ tokens }) => tokens)];
  const isBarcode = field.kind === 'barcode';
  const before = setup.filter(({ code }) => code !== 'LR' && (isBarcode || code !== 'BY')).map(({ text }) => text);
  const commands = field.tokens
    .filter(({ code }) => code !== 'FR' && code !== 'FS' && code !== 'LR' && !BETWEEN.test(code))
    .map(({ code, name, text }) => {
      if (!field.isWhite || !(code in WITH_COLOR)) return text;
      const values = text.slice(name.length).split(',');
      values[WITH_COLOR[code]] = 'B';
      return name + values;
    });
  const files = stored
    .filter(({ code, parameters }) =>
      code === 'DU' || /^[^,]*,[^,]*,\s*T/i.test(code === 'DY' ? parameters : '')
        ? [...setup, ...used].some((token) => FONT.test(token.code))
        : used.some((token) => RECALLS.test(token.code))
    )
    .map(({ text }) => `${text}\n`);
  const given = isRecall(field) ? givenText(values, fields.filter(isRecall).length === 1) : '';
  return [
    ...files,
    ...recalled.map(formatText),
    '^XA',
    ...before,
    ...sourcesOf(field, values),
    ...commands,
    '^FS',
    given,
    '^XZ',
  ].join('');
}

/**
 * The labels in ZPL. Each is { start, end, insertAt, before, width, length, isStored, recalled, tokens, fields,
 * settingsBefore, settings }, with its size in dots, or null when neither it nor a label before it sets one. recalled
 * are the labels before it that store the formats which it recalls. before are the commands of
 * other labels that count for it. isStored tells that it is a format, which counts for no other label. settingsBefore
 * and settings are those at its start and end, see settings.mjs. A token has those before it, and the dots in one unit
 * of ^MU as its unit. That of a ^XF has the commands of the format as sets. A field is:
 * - kind: text, barcode, box, circle, ellipse, diagonal, image, symbol or other
 * - tokens, start, end: its commands, and where they stand in the ZPL
 * - before: the settings before it that count for it, as commands
 * - settingsBefore, settings: what counts before it, and with its own commands, see settings.mjs
 * - x, y: its position in dots, without that of ^LH
 * - isWhite, isReversed: how it is printed
 * - group: the number that it shares with other fields, or null
 * - slot: { number, prompt, isOpen, source } of ^FN, or null. source is the data that another field of the label has
 *   for this number, or null. Without one, writer has the tokens and settings of the field that tells how to write it
 * - valueOf: the index of the field with ^XF that prints this one, because it is a value for a stored format, or null
 * - isFixed: whether it has no place of its own, as such a value and ^XF itself
 * - given: for one with ^XF, the values as [{ field, prompt }], where the prompt is that of the format
 * - zpl: a label with only this field, or nothing for such a value
 */
export function parse(zpl, { density = 8 } = {}) {
  const labels = [];
  let setup = []; // the commands that count for the next field
  let kept = []; // the same with those that move or turn a whole label, at the start of the next label
  const stored = [];
  const formats = new Map(); // the labels that store them, by name
  let label = null;
  let group = [];
  let settings = defaultSettings(density);
  let setupAtStart; // of the label
  const left = { ...MAX_RECALLED };

  const closeField = () => {
    const first = group.findIndex(({ code }) => !SETUP.test(code) && !BETWEEN.test(code));
    const tokens = first < 0 ? [] : group.slice(first);
    const before = [...setup, ...group.slice(0, Math.max(first, 0)).filter(({ code }) => SETUP.test(code))];
    if (tokens.some(({ code }) => CONTENT.test(code))) {
      const [x, y] = lengthsOf(tokens, tokens.findLast(({ code }) => /^F[OT]$/.test(code))?.code);
      const settingsBefore = tokens[0].settings;
      const ownSettings = followAll(settingsBefore, tokens);
      const colored = tokens.find(({ code }) => code in WITH_COLOR);
      const field = {
        index: label.fields.length,
        kind: kindOf(tokens),
        tokens,
        before,
        start: tokens[0].start,
        end: tokens.at(-1).end,
        settingsBefore,
        settings: ownSettings,
        x: x || 0,
        y: y || 0,
        isWhite: !!colored && colored.parameters.split(',')[WITH_COLOR[colored.code]]?.trim().toUpperCase() === 'W',
        isReversed: tokens.some(({ code }) => code === 'FR') || ownSettings.LR[0] === 'Y',
        group: tokens.map(groupIn).findLast(Boolean) ?? null,
        slot: slotOf(tokens),
      };
      label.fields.push(field);
    }
    setup.push(...settingsIn(group).filter(({ code }) => code !== 'FE')); // ^FE counts for one field
    group = [];
  };

  const closeLabel = () => {
    closeField();
    const { fields, tokens } = label;
    label.settings = settings;
    label.isStored = tokens.some(({ code }) => code === 'DF');
    label.recalled = recalledBy(tokens, formats);
    const recall = fields.find(isRecall);
    for (const field of fields) {
      const hasPlace = field.tokens.some(({ code }) => /^F[OT]$/.test(code));
      const isValue = recall && field.slot && !field.slot.isOpen && (!hasPlace || field.index > recall.index);
      field.valueOf = isValue ? recall.index : null;
      field.isFixed = isValue || isRecall(field);
    }
    for (const field of fields) {
      const recalled = isRecall(field) ? recalledBy(field.tokens, formats) : [];
      field.zpl = pieceOf(field, field.before, stored, { recalled, fields });
      if (!isRecall(field)) continue;
      const slots = recalled.flatMap((format) => format.fields.map(({ slot }) => slot)).filter(Boolean);
      const prompts = new Map(slots.map(({ number, prompt }) => [number, prompt]));
      field.given = fields
        .filter(({ slot }) => slot && !slot.isOpen)
        .map((value) => ({ field: value, prompt: prompts.get(value.slot.number) ?? '' }));
    }
    if (!label.isStored) return;
    const name = nameIn(tokens, 'DF');
    const isOther = (format) => parametersOf(format.tokens, 'DF')[0] !== parametersOf(tokens, 'DF')[0]; // on another drive
    formats.set(name, [...(formats.get(name) ?? []).filter(isOther), label]);
  };

  for (const token of tokenize(zpl)) {
    const { code } = token;
    if (/^D[GUY]$/.test(code)) stored.push(token);
    if (code === 'XA') {
      if (label) continue;
      const { length } = zpl;
      label = { start: token.start, end: length, insertAt: length, before: kept, tokens: [], fields: [] };
      label.settingsBefore = settings;
      left.label = MAX_RECALLED.label;
      setupAtStart = [...setup];
      labels.push(label);
      continue;
    }
    if (!label) continue;
    if (code === 'XZ') {
      Object.assign(label, { end: token.end, insertAt: token.start });
      closeLabel();
      // Like core/label-defaults.js: the next label has the settings of this one, except ^MU and ^PA. A stored format has
      // not set anything yet
      if (label.isStored) [setup, settings] = [setupAtStart, label.settingsBefore];
      else {
        const next = afterLabel(settings);
        const lasting = (tokens) => tokens.filter(({ code: other }) => other !== 'PA');
        const inDots = isSame(settings, next, 'MU') ? [] : [{ code: 'MU', text: '^MUD,1,1' }];
        setup = [...lasting(setup), ...inDots];
        const own = label.tokens
          .flatMap((each) => each.sets ?? each)
          .filter((each) => SETUP.test(each.code) || KEPT_SHIFT.test(each.code));
        if (own.length) kept = [...kept, ...lasting(own), ...inDots];
        settings = next;
      }
      label = null;
      continue;
    }
    if (/^F[OT]$/.test(code) && endsAtPosition(group)) closeField();
    label.tokens.push(token);
    group.push(token);
    token.unit = unitOf(settings);
    token.settings = settings;
    if (code === 'XF') recallSettings(token, formats.get(nameIn([token], 'XF')) ?? [], left);
    settings = follow(settings, token);
    if (code === 'FS') closeField();
  }
  if (label) closeLabel();

  for (const each of labels) {
    const { PW, LL } = each.settings; // also those of a format that it recalls
    [each.width, each.length] = [PW[0], LL[0]];
    for (const field of each.fields) {
      // The rest of the group can be gone
      if (field.group && !each.fields.some((other) => other !== field && other.group === field.group))
        field.group = null;
      if (!field.slot?.isOpen) continue;
      const source = each.fields.find(({ slot }) => slot && !slot.isOpen && slot.number === field.slot.number);
      if (source) field.slot.source = dataOf(source);
      else field.slot.writer = writerOf(each.fields, field.slot.number);
    }
  }
  return labels;
}

// All fields of one number get the same data. A barcode with other data is worse than a text with a code in it, so it is
// written for a barcode if there is one. Most of them have no codes, so those of a PDF417 would be in their data
function writerOf(fields, number) {
  const users = fields.filter(({ slot }) => slot?.isOpen && slot.number === number);
  const byCode = (code) => users.find((user) => barcodeOf(user)?.code === code);
  const other = users.find((user) => barcodeOf(user) && barcodeOf(user).code !== 'B7');
  const { tokens, settings } = byCode('BQ') ?? byCode('BC') ?? other ?? byCode('B7') ?? users[0];
  return { tokens, settings };
}

/** Whether a field has a ^FT without a coordinate. */
export const lacksPlace = ({ tokens, isFixed }) => {
  const position = tokens.findLast(({ code }) => /^F[OT]$/.test(code));
  return !isFixed && position?.code === 'FT' && [0, 1].some((i) => !parametersOf([position], 'FT')[i]);
};

/** Whether a label has a ^FT without a coordinate. Only the printer knows where such a field goes on after the last one. */
export const hasOpenPlaces = (label) => !label.recalled.length && label.fields.some(lacksPlace);

/** The fields of such a label with the places that they have on it: placed is the same label, with all coordinates. */
export function withPlaces({ fields }, placed) {
  if (fields.length !== placed.fields.length) return fields; // it has just changed
  return fields.map((field, i) => {
    if (!lacksPlace(field)) return field;
    const { x, y } = placed.fields[i];
    const { text, unit, parameters } = field.tokens.findLast(({ code }) => code === 'FT');
    const [, , ...rest] = parameters.split(',');
    const position = `^FT${[inUnit(x, unit), inUnit(y, unit), ...rest]}`;
    return { ...field, x, y, zpl: field.zpl.replace(text, () => position) };
  });
}

/** The names of the variables in ZPL, such as {{name}}. */
export const variablesOf = (zpl, delimiters = DELIMITERS) => [
  ...new Set([...zpl.matchAll(placeholders(delimiters))].map(([, name]) => name)),
];

/**
 * Replace parts of a text. edits: [{ start, end, text }], which do not overlap. Returns the new text, and
 * toOriginal(offset), which finds the same place in the old one.
 */
export function replaceWithOffsets(original, edits) {
  const done = []; // { start, end } in the new text, and by how much the original is longer up to there
  let text = '';
  let from = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    text += original.slice(from, edit.start);
    const start = text.length;
    text += edit.text;
    from = edit.end;
    done.push({ start, end: text.length, at: edit.start, shift: from - text.length });
  }
  text += original.slice(from);
  const toOriginal = (offset) => {
    const last = done.findLast(({ start }) => start <= offset);
    if (!last) return offset;
    return offset < last.end ? last.at : offset + last.shift;
  };
  return { text, toOriginal };
}

/** A text with the values of its variables. One without a value stays as it is, but not one whose value is empty. */
export const fillText = (text, values, delimiters = DELIMITERS) =>
  text.replace(placeholders(delimiters), (variable, name) => (Object.hasOwn(values, name) ? values[name] : variable));

/**
 * ZPL with the values of its variables, as { text, toOriginal }. Each value is printed as it is: what would start a
 * command is written with ^FH, and see escapeValue(). The names of variables without a value are printed.
 */
export function fillInWithOffsets(zpl, values, delimiters = DELIMITERS) {
  const found = Array.from(zpl.matchAll(placeholders(delimiters)), ({ 0: variable, 1: name, index }) => ({
    start: index,
    end: index + variable.length,
    text: Object.hasOwn(values, name) ? values[name] : variable,
    hasValue: Object.hasOwn(values, name),
  }));
  if (!found.length) return replaceWithOffsets(zpl, []);
  const edits = [];
  let next = 0;
  for (const tokens of groupFields(readTokens(zpl))) {
    const hex = tokens.findLast(({ code }) => code === 'FH');
    for (const token of tokens) {
      const first = next;
      while (next < found.length && found[next].start < token.end) next++;
      if (next > first) edits.push(...fillToken(token, found.slice(first, next), hex, tokens));
    }
  }
  return replaceWithOffsets(zpl, edits);
}

/**
 * Subset C of Code 128 only has pairs of digits. For values that are something else, the part of the data between two
 * codes is written in subset B, or only its last digit if the number of digits is odd. Returns the edits of the codes,
 * and changes the texts of the variables. Those without a value are left as they are.
 */
function leaveSubsetC(token, variables) {
  const edits = [];
  const at = token.end - token.parameters.length;
  const inside = ({ start, end }) => variables.some((variable) => start < variable.end && variable.start < end);
  const codes = Array.from(token.parameters.matchAll(/>./g), ({ 0: code, index }) => ({
    code,
    start: at + index,
    end: at + index + 2,
  })).filter((code) => !inside(code));
  const first = at + token.parameters.search(/\S|$/);
  const isSwitch = ({ code, start }) => (start === first ? /[579:;]/ : /[567]/).test(code[1]);
  let subset = 'B';
  for (const [i, { code, start, end }] of codes.entries()) {
    if (!isSwitch({ code, start })) continue;
    const before = subset;
    subset = { ';': 'C', 5: 'C', 9: 'A', 7: 'A' }[code[1]] ?? 'B';
    if (subset !== 'C') continue;
    const next = codes.slice(i + 1).find((other) => isSwitch(other));
    const own = variables.filter((variable) => variable.start >= end && variable.end <= (next?.start ?? token.end));
    if (!own.length || own.some(({ hasValue }) => !hasValue)) continue;
    const parts = []; // what is printed between the codes, and the numbers of digits that are there
    let from = end;
    for (const variable of own) {
      parts.push(token.text.slice(from - token.start, variable.start - token.start), variable.text);
      from = variable.end;
    }
    const rest = token.text.slice(from - token.start, (next?.start ?? token.end) - token.start).trimEnd();
    const data = [...parts, rest].join('');
    const last = own.at(-1);
    const runs = data.split(/>[0-9:;<=]/).map((run) => run.replace(/\s/g, ''));
    const isEven = runs.every((run) => /^(?:\d\d)*$/.test(run));
    const isLost = own.some(({ text }) => /[\s>]/.test(text)); // subset C leaves these out
    if (isEven && !isLost) continue;
    if (!next && !rest && /^(?:\d\d)*\d$/.test(data) && last.text) {
      last.text = `${last.text.slice(0, -1)}>6${last.text.slice(-1)}`;
      continue;
    }
    // In subset B, >6 stands for something else
    const toB = { '>;': '>:', '>5': before === 'A' ? '>6' : '' };
    edits.push({ start, end, text: toB[code] });
    subset = 'B';
    if (next?.code === '>6') edits.push({ start: next.start, end: next.end, text: '' });
  }
  return edits;
}

// The edits that put texts into a command of a field with these tokens: [{ start, end, text }]
function fillToken(token, found, hex, tokens) {
  const lineBreak = lineBreakOf(tokens);
  const isData = DATA.test(token.code);
  const variables = found.map((variable) => {
    const text = variable.hasValue && isData ? escapeValue(tokens, variable.text) : variable.text;
    return { ...variable, text: breakLines(text, lineBreak) };
  });
  const isCode128 = isData && tokens.findLast(({ code }) => BARCODE.test(code))?.code === 'BC';
  const codes = isCode128 && !isPlain128(tokens) && modeOf(tokens) !== 'D' ? leaveSubsetC(token, variables) : [];
  const edit = (write) => variables.map((variable) => ({ ...variable, text: write(variable.text) }));
  if (!isData) return edit((text) => text.replace(/[\^~]/g, ' '));
  const write = (ownHex) => edit((text) => writeData(text, { hex: ownHex, code: token.code, lineBreak }).data);
  if (hex || !variables.some(({ text }) => needsHex(text, token.code))) return [...codes, ...write(hex)];
  // With a ^FH, the underlines that are there would start codes too
  const marks = Array.from(token.text.matchAll(/_/g), ({ index }) => token.start + index)
    .filter((at) => !variables.some(({ start, end }) => at >= start && at < end))
    .map((at) => ({ start: at, end: at + 1, text: '_5F' }));
  return [{ start: token.start, end: token.start, text: '^FH' }, ...marks, ...codes, ...write(DEFAULT_HEX)];
}

export const fillIn = (zpl, values, delimiters) => fillInWithOffsets(zpl, values, delimiters).text;

/** Whether a box is a line, filled or null: ^GB draws all of them. */
export function boxStyle(field) {
  const [width = 1, height = 1, thickness = 1] = lengthsOf(field.tokens, 'GB').map((value) => value || 1);
  const [short, long] = [width, height].sort((a, b) => a - b);
  if (short > thickness) return null;
  return long >= 10 * thickness ? 'line' : 'filled';
}

/** A short name for a field, for the list of elements. */
export function describeField(field, content) {
  const names = { circle: 'Circle', ellipse: 'Ellipse', diagonal: 'Diagonal line', image: 'Image', symbol: 'Symbol' };
  const text = field.slot?.isOpen ? field.slot.prompt || `Field ${field.slot.number}` : content;
  if (isRecall(field)) return `Format ${parametersOf(field.tokens, 'XF')[0]}`;
  if (field.kind === 'text') return text || 'Empty text';
  if (field.kind === 'barcode') return `${BARCODES[barcodeOf(field).code]?.label ?? 'Barcode'}: ${text}`;
  if (field.kind === 'box') return { line: 'Line', filled: 'Filled box' }[boxStyle(field)] ?? 'Box';
  return names[field.kind] ?? field.tokens.find(({ code }) => CONTENT.test(code)).name;
}
