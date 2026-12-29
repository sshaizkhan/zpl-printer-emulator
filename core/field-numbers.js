/** Fields with a number (^FN): their data fills other fields with that number, or is put into the data of others (^FE). */
const { indicatorOf, readCodes, splitCodes } = require('./hex');
const { firstSerial } = require('./serial');
const { groupFields, tokenize } = require('./tokens');

const DATA = /^(?:F[DV]|SN)$/;
const OF_FIELD = /^(?:A@?|B[^Y]|F[^EW]|G[BCDEFS]|I[LM]|S[FN]|TB|XG)$/; // the others also count for the fields after it
// What a ^CI can change: codes of ^FH, characters that are not ASCII, and the ones that ^CI0 to ^CI12 replace
const DEPENDS_ON_CHARSET = /[^ -~]|[#@[\\\]^`{|}~]/;

const MAX_CHARACTERS = 3072; // of the data of a field, in Zebra's guide

const lastOf = (tokens, name) => tokens.findLast((token) => token.name === name);
const newToken = (name, parameters) => ({ name, code: name.slice(1), parameters, text: name + parameters });

/** The data of a field as { text, code }: code is how ^FH_ writes the character, and is missing without ^FH. */
function charactersOf(tokens, charset) {
  const { name, parameters } = tokens.find(({ code }) => DATA.test(code));
  const indicator = indicatorOf(tokens);
  const data = name === '^SN' ? firstSerial(parameters, indicator) : parameters.replace(/[\r\n]/g, '');
  return splitCodes(data, indicator).flatMap(({ codes, text }) => {
    if (!codes) return { text };
    const written = codes.map((code) => `_${code.slice(1)}`);
    return readCodes(written, parseInt(charset) || 0).map((character) => ({
      text: character.text,
      code: character.written,
    }));
  });
}

/** What a ^FE refers to: 1 is all of field 1, "1,f,2,3" are three characters from the second one, and b counts from the end. */
function pick(reference, sources) {
  const [, number, from, start, count] = /^(\d+)(?:,([fb]),(\d+),(\d+))?$/i.exec(reference) ?? [];
  const source = sources.get(Number(number));
  if (!source) return [];
  source.isEmbedded = true;
  if (!from) return source.characters;
  if (!Number(start)) return [];
  const characters = /b/i.test(from) ? [...source.characters].reverse() : source.characters;
  const picked = characters.slice(start - 1, Number(start) - 1 + Number(count));
  return /b/i.test(from) ? picked.reverse() : picked;
}

/** The commands of a field with ^FE, with the data that it takes from fields before it. */
function embed(commands, sources, charset) {
  const embedding = lastOf(commands, '^FE');
  const data = commands.find(({ code }) => /^F[DV]$/.test(code));
  if (!embedding || !data) return commands;
  const mark = embedding.parameters.trim()[0] ?? '#';
  const parts = [[]]; // those between two marks are references
  for (const character of charactersOf(commands, charset)) {
    if (character.text === mark) parts.push([]);
    else parts.at(-1).push(character);
  }
  // A mark without another one after it is printed
  const rest = parts.length % 2 ? [] : [{ text: mark }, ...parts.pop()];
  const nameOf = (part) => part.map(({ text }) => text).join('');
  const characters = [];
  for (const [i, part] of [...parts, rest].entries()) {
    const isReference = i % 2 && i < parts.length;
    characters.push(...(isReference ? pick(nameOf(part), sources) : part).slice(0, MAX_CHARACTERS));
    if (characters.length >= MAX_CHARACTERS) break; // fields that embed each other could double it without end
  }
  characters.splice(MAX_CHARACTERS);
  const hasCodes = characters.some(({ code }) => code);
  const write = ({ text, code }) => (hasCodes ? (code ?? text.replace('_', '_5F')) : text);
  return commands.flatMap((token) => {
    if (token.name === '^FE' || token.name === '^FH') return [];
    if (token !== data) return token;
    return [...(hasCodes ? [newToken('^FH', '')] : []), newToken(data.name, characters.map(write).join(''))];
  });
}

/**
 * Merge the fields that have the same number. The first one with data fills those without, and is then not printed
 * itself, unless it has a position and comes before them. charset: the parameters of the ^CI that counts at the start.
 */
function fillFields(zpl, charset = '0') {
  if (!/\^F[EN]/i.test(zpl)) return zpl;
  const sources = new Map(); // the first field with data, by number
  const fields = groupFields(tokenize(zpl)).map((tokens, index) => {
    charset = lastOf(tokens, '^CI')?.parameters.trim() ?? charset;
    const slot = tokens.find(({ name }) => name === '^FN');
    const commands = embed(
      tokens.filter(({ name }) => name !== '^FN'),
      sources,
      charset
    );
    const field = {
      index,
      charset,
      commands,
      number: slot && (parseInt(slot.parameters, 10) || 0),
      hasData: commands.some(({ code }) => DATA.test(code)),
      hasPosition: commands.some(({ code }) => /^F[OT]$/.test(code)),
    };
    if (slot && field.hasData && !sources.has(field.number)) {
      field.characters = charactersOf(commands, charset);
      sources.set(field.number, field);
    }
    return field;
  });

  const isNumbered = ({ number }) => number !== undefined;
  const used = new Set([...sources.values()].filter(({ isEmbedded, hasPosition }) => isEmbedded && !hasPosition));
  const filled = fields.map(({ commands, ...field }) => {
    if (!isNumbered(field) || field.hasData) return commands;
    const source = sources.get(field.number);
    if (source && (field.index < source.index || !source.hasPosition)) used.add(source);
    // Without data, nothing is printed, not even an empty barcode
    if (!source) return commands.filter(({ code }) => !/^B[^Y]$/.test(code));
    // ^FH and ^FC tell how to read the data
    const data = source.commands.filter(({ code }) => DATA.test(code) || /^F[HC]$/.test(code));
    // A ^FE only counts in the field of the data
    const target = commands.filter(({ name }) => name !== '^FE');
    const end = target.length - (target.at(-1)?.name === '^FS' ? 1 : 0);
    const own = [...target.slice(0, end), ...data, ...target.slice(end)];
    const isSame =
      source.charset === field.charset ||
      !source.characters.some(({ text, code }) => code || DEPENDS_ON_CHARSET.test(text));
    // It is read with the character set that counts where it stands
    if (isSame) return own;
    const others = own.filter(({ name }) => name !== '^CI');
    return [newToken('^CI', source.charset), ...others, newToken('^CI', field.charset)];
  });
  return filled
    .flatMap((commands, i) => (used.has(fields[i]) ? commands.filter(({ code }) => !OF_FIELD.test(code)) : commands))
    .map(({ text }) => text)
    .join('');
}

module.exports = { fillFields };
