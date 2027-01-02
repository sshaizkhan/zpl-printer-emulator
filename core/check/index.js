/** Finds mistakes in ZPL that a printer would silently ignore, or print as something else. */
const { serialCharacters } = require('../copies');
const { findMisread, printText, readCharset } = require('../character-sets');
const { decodeHex, splitCodes } = require('../hex');
const { addDefaults } = require('../label-defaults');
const { hasBinary } = require('../prefixes');
const { findForeign } = require('../image-data');
const { withGraphics } = require('../storage');
const { inchesToDots, labelSize } = require('../units');
const { checkBarcodeData } = require('./barcode-data');
const { findMissing } = require('./characters');
const { COMMANDS, describeCommands, NUMBER, PARAMETERS, isKnown } = require('./commands');
const { PLACEHOLDER, checkLayout } = require('./layout');
const { groupFields, tokenize } = require('./tokens');

const MAX_PROBLEMS = 100;
const SEVERITIES = { error: 'error', warning: 'warning', info: 'note' }; // the worst one first, and what to call them
const PRINTS = /^(?:F[DV]|SN|G[BCDEFS]|XG|XF|IM|IL)$/;
const RECALLS = /^(?:XG|XF|IM|IL)$/;
const BUILT_IN_FONTS = /^[0A-HP-V]$/;
const WITHOUT_PARAMETERS = /^(?:XA|XZ|FS|FR)$/;
const SGD = /! ?U1?\s[^\r\n]*/g; // Set-Get-Do commands

const inOrder = (a, b) => a.start - b.start;
/** The escapes of ^FH that stand for a letter or digit, which nobody has to escape. Then a part of the text was meant. */
function findAccidental(data, mark) {
  const parts = splitCodes(data, mark);
  if (!parts.some(({ text }) => text?.trim())) return []; // some programs escape everything
  return parts
    .flatMap(({ codes = [] }) => codes.map((text) => ({ text, printed: decodeHex(text, mark) })))
    .filter(({ printed }) => /^[A-Z\d]$/i.test(printed));
}

const quote = (value) => `"${value.length > 20 ? `${value.slice(0, 20)}...` : value}"`;

/** What is told for each reason why a part of the check did not run. docs/check-findings.md explains them. */
const SKIPPED = {
  file_missing: 'A file of this label is not stored',
  format_only: 'It is only stored as a format. Recall it with ^XF to check it',
  missing_xz: 'The label has no ^XZ',
  too_large: 'The label is too large',
  too_many_images: 'The label has too many problems or PDF417 barcodes to check all fields',
  too_many_barcodes: 'The label has too many barcodes to check them one by one',
  placeholder: 'The data has a placeholder, such as {{name}}',
  unsupported: 'The barcode reader does not know this kind of barcode',
  has_problem: 'This barcode has another problem, so it was not read',
  not_drawn: 'The barcode could not be drawn on its own',
  reader_failed: 'The barcode reader cannot read it, also with nothing around it',
};

/**
 * Collects the problems of one text. Each is reported about a token, or a part of one. toOriginal turns an offset of a
 * token into one in this text.
 */
class Report {
  constructor(text, toOriginal) {
    this.text = text;
    this.toOriginal = toOriginal;
    this.problems = [];
    this.skipped = [];
    this.counts = { error: 0, warning: 0, info: 0 };
  }

  /** id is stable, unlike the message. All of them are in docs/check-findings.md. */
  add(severity, id, { name, ...token }, message) {
    this.counts[severity]++;
    this.problems.push({ id, severity, message, command: name ?? null, start: token.start, end: token.end });
  }

  /** check: "layout" or "scan", which did not run for a token. reason: a key of SKIPPED */
  skip(check, reason, { name, start, end }) {
    this.skipped.push({ check, reason, message: SKIPPED[reason], command: name ?? null, start, end });
  }

  // The errors, then the warnings if there is room, in the order of the text
  get listed() {
    const names = Object.keys(SEVERITIES);
    const byWeight = (a, b) => names.indexOf(a.severity) - names.indexOf(b.severity);
    const problems = this.problems.sort(inOrder);
    const chosen = new Set([...problems].sort(byWeight).slice(0, MAX_PROBLEMS));
    return problems.filter((problem) => chosen.has(problem));
  }

  /** What inspect() resolves to */
  get result() {
    const { listed, counts } = this;
    const omitted = { ...counts };
    for (const { severity } of listed) omitted[severity]--;
    return {
      findings: this.locate(listed),
      counts,
      omitted,
      skipped: this.locate(this.skipped.sort(inOrder).slice(0, MAX_PROBLEMS)),
      skippedCount: this.skipped.length,
    };
  }

  /** The same with lines, columns and offsets in the text that was sent. Each line break is only passed once. */
  locate(list) {
    const findBreak = (from) => (this.text.indexOf('\n', from) + 1 || Infinity) - 1;
    let [line, lineStart, lineEnd] = [1, 0, findBreak(0)];
    return list.map(({ start: from, end: to, ...rest }) => {
      const [start, end] = [this.toOriginal(from), this.toOriginal(to)];
      while (lineEnd < start) {
        line++;
        lineStart = lineEnd + 1;
        lineEnd = findBreak(lineStart);
      }
      return { ...rest, line, column: start - lineStart + 1, start, end };
    });
  }
}

function reportUnknown(token, previous, report) {
  const { name } = token;
  const [prefix, code] = [name[0], name.slice(1)];
  const other = prefix === '^' ? '~' : '^';
  const hint = previous?.code === 'FD' && prefix === '^' ? '. To print a ^, write _5E and put ^FH before ^FD' : '';
  if (!code) report.add('error', 'empty_command', token, `There is no command after ${prefix}${hint}`);
  else if (COMMANDS[other].has(code))
    report.add('error', 'unknown_command', token, `There is no ${name}, only ${other}${code}`);
  else {
    const meant = prefix + code.replace('0', 'O');
    const typo = meant !== name && COMMANDS[prefix].has(meant.slice(1)) ? `, only ${meant} with the letter O` : hint;
    report.add('error', 'unknown_command', token, `There is no command ${name}${typo}`);
  }
}

// Text that belongs to no command. offset is where it starts in the token.
function checkStrayText(token, offset, report) {
  const text = token.text.slice(offset).replace(SGD, (command) => ' '.repeat(command.length));
  const [stray] = /[^\s\x00-\x20](?:.*[^\s])?/s.exec(text) ?? [];
  if (!stray) return;
  const start = token.start + offset + text.indexOf(stray);
  report.add(
    'warning',
    'stray_text',
    { start, end: start + stray.length },
    'This text is ignored. Write comments as ^FX'
  );
}

function checkParameters(token, { unit, fonts }, report) {
  const { code } = token;
  let { parameters } = token;
  if (code === 'A') {
    const font = /^[A-Z0-9]?/i.exec(parameters)[0].toUpperCase(); // without one, that of ^CF counts
    parameters = parameters.slice(font.length);
    if (font && !BUILT_IN_FONTS.test(font) && !fonts.has(font)) {
      report.add('warning', 'unknown_font', token, `Printers have no font ${font}, unless ^CW assigns one`);
    }
  }
  const specs = PARAMETERS[code];
  if (!specs) return;
  const values = parameters.split(',').map((value) => value.trim());
  values.forEach((value, i) => {
    const spec = specs[i];
    if (!value || !spec) return;
    if (spec.isLength && unit !== 'D' ? NUMBER.test(value) : spec.accepts(value)) return;
    const expected = spec.isLength && unit !== 'D' ? 'a number' : spec.expected;
    report.add('warning', 'invalid_parameter', token, `The ${spec.name} must be ${expected}, not ${quote(value)}`);
  });
  if (values.slice(specs.length).some(Boolean)) {
    report.add('warning', 'extra_parameters', token, `It has ${specs.length} parameters, the others are ignored`);
  }
}

// ^SF: both end with the last character of the data
function checkIncrement(token, report) {
  const [mask, increment = ''] = token.parameters.split(',').map((value) => value.trim());
  for (let i = 1; i <= Math.min(mask.length, increment.length); i++) {
    const [letter, step] = [mask.at(-i), increment.at(-i)];
    const counted = serialCharacters(letter);
    if (!counted || counted.includes(step)) continue;
    const [first, last] = [counted[0], counted.at(-1)];
    const message = `${quote(step)} in the increment adds nothing: ${letter} in the mask counts from ${first} to ${last}`;
    report.add('warning', 'serial_increment', token, message);
    return;
  }
}

// The number of bytes in the data of an image, or null when it is compressed
function countBytes(data) {
  const digits = data.replace(/\s/g, '');
  return /^[0-9A-F]*$/i.test(digits) ? digits.length / 2 : null;
}

function checkImage(token, report) {
  const values = token.parameters.split(',');
  let [total, perRow, data] = [values[1], values[2], values.slice(3).join(',')]; // ~DG
  if (token.code === 'GF') {
    if (!/^A?$/i.test(values[0].trim())) return;
    [total, perRow, data] = [values[2], values[3], values.slice(4).join(',')];
  }
  const foreign = findForeign(data);
  if (foreign)
    report.add('warning', 'image_foreign_data', token, `${quote(foreign)} is no part of an image, so it is ignored`);
  [total, perRow] = [Number(total), Number(perRow)];
  if (!(total > 0 && perRow > 0)) {
    report.add('error', 'image_size_missing', token, 'It needs the number of bytes, and the number of bytes in a row');
    return;
  }
  if (total % perRow)
    report.add('warning', 'image_rows_uneven', token, `${total} bytes cannot be split into rows of ${perRow}`);
  const bytes = countBytes(data);
  if (bytes !== null && bytes !== total) {
    report.add('warning', 'image_size_mismatch', token, `The image should have ${total} bytes, but there are ${bytes}`);
  }
}

// How the text is read, and which fonts there are. This stays for the labels after it.
function readSettings({ code, parameters }, state) {
  const [first] = parameters.trim().toUpperCase();
  if (code === 'MU' && /[DIM]/.test(first)) state.unit = first;
  if (code === 'CI' && /^\d+/.test(parameters)) state.charset = readCharset(parameters);
  if (code === 'CW' && first) state.fonts.add(first);
  if (code === 'CF' && /[A-Z0-9]/.test(first)) state.font = first;
}

function checkField({ tokens, hasContent, closed }, state, report) {
  const find = (codes) => tokens.find(({ code }) => codes.test(code));
  const codes = tokens.filter(({ code }) => /^(?:B[^Y]|GS)$/.test(code)); // barcodes and symbols are drawn from the data
  const drawn = codes.at(-1);
  const [data, second] = tokens.filter(({ code }) => /^(?:F[DV]|SN)$/.test(code));
  const isTemplate = !!find(/^FN$/);

  if (second) report.add('warning', 'duplicate_data', second, 'This field already has data. Is ^FS missing before it?');
  if (codes.length > 1)
    report.add(
      'warning',
      'duplicate_barcode',
      drawn,
      `This field already has ${codes[0].name}. Is ^FS missing before it?`
    );
  if (hasContent && !closed) {
    const last = tokens.findLast(({ code }) => PRINTS.test(code)) ?? tokens.at(-1);
    report.add('warning', 'missing_fs', last, '^FS is missing at the end of this field');
  }
  const block = find(/^FB$/);
  if (block && !(parseFloat(block.parameters) > 0)) {
    report.add('warning', 'text_block_without_width', block, 'Without a width, the text is not printed');
  }
  if (!data) {
    const empty = drawn ?? find(/^A@?$/);
    const isEmpty = drawn?.code === 'GS' ? !isTemplate : !hasContent; // ^GS alone counts as content
    if (empty && isEmpty)
      report.add('warning', 'field_without_data', empty, 'It prints nothing, because the field has no ^FD');
    return;
  }

  let text = data.code === 'SN' ? data.parameters.split(',')[0] : data.parameters;
  const hex = find(/^FH$/);
  if (hex) {
    const mark = hex.parameters.trim()[0] ?? '_';
    const escaped = mark.replace(/[^\w]/g, '\\$&');
    if (new RegExp(`${escaped}(?![0-9A-F]{2})`, 'i').test(text.replaceAll(mark + mark, ''))) {
      report.add('warning', 'invalid_hex', data, `With ^FH, two hexadecimal digits must follow ${mark}`);
    }
    const [accidental] = findAccidental(text, mark);
    if (accidental) {
      const code = mark + mark.charCodeAt(0).toString(16).toUpperCase();
      const message = `With ^FH, ${accidental.text} prints as ${accidental.printed}. To print ${mark}, write ${code}`;
      report.add('warning', 'hex_replaces_text', data, message);
    }
    text = decodeHex(text, mark, state.charset);
  }
  const misread = !state.warnedUnicode && findMisread(data.parameters, tokens, state.charset);
  if (misread) {
    state.warnedUnicode = true;
    report.add('warning', 'utf8_misread', data, misread);
  }
  if (!drawn) {
    const [named] = tokens.findLast(({ code }) => /^A@?$/.test(code))?.parameters.toUpperCase() ?? '';
    const isOwn = !!find(/^A@$/); // from a file, or it is only known in the label that recalls this
    const font = /[A-Z0-9]/.test(named) ? named : state.font;
    if (!isOwn && !(isTemplate && !named) && BUILT_IN_FONTS.test(font) && !state.fonts.has(font)) {
      const written = data.code === 'SN' ? data.parameters.split(',')[0] : data.parameters;
      state.texts.push({ token: data, font, text: printText(written, tokens, state.charset) });
    }
  }
  // What a placeholder stands for is not known. ^BX has a parameter to check
  const isUnknown = PLACEHOLDER.test(text) && drawn?.code !== 'BX';
  if (drawn && !isTemplate && !isUnknown && !find(/^F[CE]$/)) {
    const values = drawn.parameters.split(',').map((value) => value.trim());
    const problem = text
      ? checkBarcodeData(drawn.code, text, values)
      : { id: 'data_empty', severity: 'warning', message: 'The data is empty, so it prints nothing' };
    if (problem) report.add(problem.severity, problem.id, data, problem.message);
  }
}

// From the first of some tokens to the end of the last one
const rangeOf = (tokens) => ({ start: tokens[0].start, end: tokens.at(-1).end });
// A recalled format can have barcodes too
const mayHaveBarcodes = (tokens) => tokens.some(({ code }) => /^(?:B[^Y]|XF)$/.test(code ?? ''));

/** Tell that the layout of a whole label was not checked. */
function skipLabel(report, range, hasBarcodes, reason) {
  report.skip('layout', reason, range);
  if (hasBarcodes) report.skip('scan', reason, range);
}

/**
 * Tells of a ^PW that is narrower than the paper and cuts off several fields, as { token, message }, or null. Then it is
 * more likely wrong than all of them, but it can be meant, so which one to change is for the user to say.
 */
function describeNarrow(tokens, problems, width, size) {
  const token = tokens.findLast(({ code }) => code === 'PW');
  const whole = inchesToDots(labelSize(size).width, size.density);
  const cut = new Set(problems.filter(({ isRight }) => isRight).map(({ index }) => index)).size;
  if (!token || width >= whole || cut < 2) return null;
  const message = `It prints only ${width} of the ${whole} dots of the paper, which cuts off ${cut} fields at the right. If they are right, write ^PW${whole}`;
  return { token, message };
}

/**
 * What the printer does with a complete label: tokens are its commands from ^XA to ^XZ. formats has the labels that are
 * only stored, by their keys, until another one recalls them.
 */
async function checkLabel(tokens, sent, { storage, media, configs, isAlone, drawn, withOverlaps }, formats, report) {
  const {
    zpl,
    graphics,
    images,
    problems: missingFiles,
    defines,
    formats: recalled,
  } = storage.process(sent, media.defaults.CI);
  const recalls = tokens.filter(({ code }) => RECALLS.test(code ?? ''));
  // Each is looked for in the whole label, so only as many as can be told. The others are counted
  report.counts.error += Math.max(missingFiles.length - MAX_PROBLEMS, 0);
  for (const { id, message } of missingFiles.slice(0, MAX_PROBLEMS)) {
    const named = recalls.find(({ parameters }) => {
      const file = parameters.split(',')[0].trim().toUpperCase().replace(/^.:/, '');
      return file && message.toUpperCase().includes(file);
    });
    const isElsewhere = isAlone && id === 'format_missing';
    report.add(isElsewhere ? 'warning' : 'error', id, named ?? recalls[0] ?? tokens[0], message);
  }

  const missing = storage.fontsOf(zpl ?? '').filter(({ file }) => !file);
  for (const { key } of missing.slice(0, MAX_PROBLEMS)) {
    const name = key.replace(/^.:/, '');
    const token = tokens.find(({ code, text }) => /^(?:A@|CW)$/.test(code ?? '') && text.toUpperCase().includes(name));
    report.add(
      'info',
      'font_missing',
      token ?? recalls[0] ?? tokens[0],
      `The font ${key} is not stored here, so another one is printed`
    );
  }

  const { media: paper, warnings } = media.read(zpl ?? '');
  for (const { id, command, message } of warnings) {
    const token = tokens.findLast(({ code }) => command.startsWith(`^${code}`));
    report.add('warning', id, token ?? tokens[0], message);
  }
  for (const path of images) {
    // Its name and size are enough to check the labels that recall it
    const { error } = storage.addImage(path, media.dotsFor(paper), async () => '');
    if (error) report.add('error', 'storage_full', tokens.find(({ code }) => code === 'IS') ?? tokens[0], error);
  }
  for (const key of recalled) formats.delete(key);
  if (!tokens.some(({ code }) => PRINTS.test(code ?? ''))) return;
  const label = { range: rangeOf(tokens), hasBarcodes: mayHaveBarcodes(tokens) };
  if (defines) {
    const before = formats.get(defines); // replaced before anything has recalled it
    if (before) skipLabel(report, before.range, before.hasBarcodes, 'format_only');
    formats.set(defines, label);
    return;
  }
  if (missingFiles.length) skipLabel(report, label.range, label.hasBarcodes, 'file_missing');
  if (!zpl || missingFiles.length) return;

  const fonts = storage.fontFilesOf(addDefaults(zpl, paper.defaults, configs.density)); // also of earlier labels
  const { problems, skipped, fieldCount } = await checkLayout(
    media.complete(await withGraphics(zpl, [...new Set([...graphics, ...fonts])]), { defaults: paper.defaults }),
    {
      density: configs.density,
      drawn,
      withOverlaps,
      ...media.dotsFor(paper),
    }
  );
  const narrow = describeNarrow(tokens, problems, media.dotsFor(paper).width, media.settingsFor(paper));
  if (narrow) report.add('warning', 'print_width_narrow', narrow.token, narrow.message);
  // Fields that a stored format or ^FN fills in cannot be found in what was sent
  const fields = groupFields(tokens);
  const find = (index) => {
    const field = fields.length === fieldCount && fields[index].tokens.filter(({ code }) => code !== 'FS');
    return field && { ...rangeOf(field), name: describe(field) };
  };
  for (const { index, id, severity, message } of problems) {
    const field = find(index);
    if (field) report.add(severity, id, field, message);
    else report.add(severity, id, recalls[0] ?? tokens[0], `A field of this label: ${message}`);
  }
  for (const { index, check, reason } of skipped) {
    report.skip(check, reason, index === undefined ? label.range : find(index) || (recalls[0] ?? tokens[0]));
  }
}

// The command that says what a field is
const describe = (tokens) =>
  (
    tokens.findLast(({ code }) => /^(?:B[^Y]|G[BCDEFS]|XG|IM|IL)$/.test(code)) ??
    tokens.find(({ code }) => /^(?:F[DV]|SN)$/.test(code)) ??
    tokens[0]
  ).name;

/**
 * Reads ZPL with the usual prefixes. Binary images in a Buffer become hexadecimal ones, because their bytes can look
 * like commands. Returns { text, zpl, toOriginal }: what was sent as a text, and a function that turns an offset in zpl
 * into one in it.
 */
function read(sent, prefixes) {
  const text = sent.toString();
  if (!Buffer.isBuffer(sent) || !hasBinary(sent.toString('latin1'))) return { text, ...prefixes.normalize(text) };
  const { zpl: bytes, toOriginal } = prefixes.normalizeBytes(sent.toString('latin1'));
  const written = Buffer.from(bytes, 'latin1');
  const zpl = written.toString();
  // Characters before an offset are not as many as bytes, unless all is ASCII
  const toByte = (offset) => (zpl.length === written.length ? offset : Buffer.byteLength(zpl.slice(0, offset)));
  return { text, zpl, toOriginal: (offset) => sent.subarray(0, toOriginal(toByte(offset))).toString().length };
}

/**
 * Check ZPL, a text or a Buffer, without printing it. printer is { configs, storage, media, prefixes }: all but configs are changed as
 * if the ZPL were printed, so give it copies. With isAlone, formats can be stored elsewhere, so a missing one is only a
 * warning. drawn and withOverlaps: see checkLayout().
 *
 * Resolves to:
 * - findings: at most 100 problems in the order of the ZPL. Each is { id, severity, message, command, line, column,
 *   start, end }. If there are more, warnings are left out before errors
 * - counts: { error, warning, info }, how many there are
 * - omitted: the same for those that are not in findings
 * - skipped: at most 100 parts of the check that did not run. Each is { check, reason, message, command, line, column,
 *   start, end }, where check is "layout" or "scan"
 * - skippedCount: how many there are
 *
 * severity is one of:
 * - error: something is not printed, or the printer does not know it
 * - warning: it prints, but probably not what was meant
 * - info: good to know
 */
async function inspect(sent, printer) {
  const { text, zpl, toOriginal } = read(sent, printer.prefixes);
  const report = new Report(text, toOriginal);
  // Earlier labels can have given letters to fonts, and chosen the character set
  const { defaults } = printer.media;
  const letters = Object.keys(defaults).flatMap((code) => /^CW(.)/.exec(code)?.[1] ?? []);
  const state = {
    unit: 'D',
    fonts: new Set(letters),
    font: defaults.CF?.[0] ?? 'A',
    charset: readCharset(defaults.CI),
    warnedUnicode: false,
    texts: [], // { token, font, text }
  };
  const tokens = tokenize(zpl);
  const labels = [];
  let label = null; // the tokens since ^XA
  let strayField = false;
  let sentFrom = 0;
  let last = null; // the last command that starts with ^
  let isCut = false; // a ~ has ended its data

  const closeLabel = () => {
    for (const field of groupFields(label)) {
      for (const token of field.tokens) readSettings(token, state);
      checkField(field, state, report);
    }
    label = null;
  };

  for (const [i, token] of tokens.entries()) {
    const { code, name } = token;
    if (name === null) {
      checkStrayText(token, 0, report);
      continue;
    }
    if (name[0] === '^') [last, isCut] = [token, false];
    else if (/^F[DVX]$/.test(last?.code)) {
      // A ~ in data ends it, and starts a command. A printer ignores one that does not exist, also in a comment
      if (!isCut && last.code !== 'FX') {
        const tilde = { name: last.name, start: token.start, end: token.start + 1 };
        report.add(
          'warning',
          'tilde_in_data',
          tilde,
          'The data ends here. To print a ~, write _7E and put ^FH before ^FD'
        );
      }
      isCut = true;
      if (!isKnown(token)) continue;
    }
    if (!isKnown(token)) {
      reportUnknown(token, tokens[i - 1], report);
      continue;
    }
    if (WITHOUT_PARAMETERS.test(code)) checkStrayText(token, name.length, report);
    // ^MU and ^CW count for the commands after them
    if (code === 'MU' || code === 'CW') readSettings(token, state);
    checkParameters(token, state, report);
    if (code === 'GF' || code === 'DG') checkImage(token, report);
    if (code === 'SF') checkIncrement(token, report);

    if (code === 'XA') {
      if (label) report.add('warning', 'missing_xz', token, '^XZ is missing before this ^XA');
      label ??= [];
      state.unit = 'D';
    }
    if (label) label.push(token);
    else if (code === 'XZ') report.add('warning', 'missing_xa', token, 'There is no ^XA before this ^XZ');
    else if (PRINTS.test(code) && !strayField) {
      strayField = true;
      report.add('error', 'missing_xa', token, 'Fields without ^XA before them are not printed');
    }
    if (code === 'XZ') {
      // Graphics can come before ^XA, and count unless there are fields too
      const from = strayField && label ? label[0].start : sentFrom;
      if (label) labels.push({ tokens: label, sent: zpl.slice(from, token.end) });
      if (label) closeLabel();
      strayField = false;
      sentFrom = token.end;
    }
  }
  if (label) {
    report.add('error', 'missing_xz', label[0], 'This label is not printed, because it has no ^XZ');
    if (label.some(({ code }) => PRINTS.test(code)))
      skipLabel(report, rangeOf(label), mayHaveBarcodes(label), 'missing_xz');
    closeLabel();
  }
  const formats = new Map();
  for (const { tokens: ofLabel, sent } of labels) await checkLabel(ofLabel, sent, printer, formats, report);
  for (const { token, font, text: printed } of state.texts) {
    const missing = await findMissing(font, printed);
    if (!missing.length) continue;
    const others = missing.length > 5 ? ' and others' : '';
    const message = `Font ${font} of the emulator does not have ${missing.slice(0, 5).join(' ')}${others}. They are not printed here`;
    report.add('warning', 'character_not_in_font', token, message);
  }
  for (const { range, hasBarcodes } of formats.values()) skipLabel(report, range, hasBarcodes, 'format_only');
  return report.result;
}

/**
 * The same as the list that /api/check returns: the findings without their IDs. If some are left out, a last one tells
 * how many, also as omitted: { error, warning, info }.
 */
const check = async (sent, printer) => listProblems(await inspect(sent, printer));

/** The list of check() from what inspect() resolves to. */
function listProblems({ findings, omitted }) {
  const problems = findings.map(({ id, ...problem }) => problem);
  const left = Object.keys(SEVERITIES).filter((name) => omitted[name]);
  if (!left.length) return problems;
  const numbers = left.map((name) => `${omitted[name]} ${SEVERITIES[name]}${omitted[name] === 1 ? '' : 's'}`);
  const message = `Only ${MAX_PROBLEMS} problems are listed. Left out: ${numbers.join(', ')}`;
  return [...problems, { ...problems.at(-1), severity: 'info', message, command: null, omitted }];
}

module.exports = { SKIPPED, check, describeCommands, inspect, listProblems };
