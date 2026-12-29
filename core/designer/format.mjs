import { tokenize } from './parse.mjs';

const ALONE = /^(?:XA|XZ|CI|CF|CW|FW|LH|LL|LR|LS|LT|MC|MD|MM|MN|MT|MU|PM|PO|PQ|PR|PW|JM|JU|DG|DU|DY)$/;
const PLACES = /^F[OTX]$/; // comments end with ^FS too

/**
 * The same ZPL with every field and every setting on a line of its own. Commands get capital letters, and what
 * they print does not change.
 */
export function beautify(zpl) {
  const lines = [''];
  let inField = false;
  let end = 0;
  const add = (text) => (lines[lines.length - 1] += text);
  const newLine = () => lines.at(-1) && lines.push('');

  for (const token of tokenize(zpl)) {
    // Text between commands is kept, such as Set-Get-Do commands
    const between = zpl.slice(end, token.start).trim();
    if (between && inField) {
      add(between); // what follows a ~ in its data
    } else if (between) {
      newLine();
      add(between);
      newLine();
    }
    end = token.end;
    const { code, name } = token;
    const isBinary = /^\^GF[BC]/i.test(token.text);
    const text = name + (isBinary ? token.parameters : token.parameters.replace(/[\r\n]+/g, ''));
    const isAlone = ALONE.test(code) && !inField;
    if (isAlone || code === 'XZ' || (PLACES.test(code) && !(code === 'FX' && inField))) newLine();
    add(text);
    if (PLACES.test(code)) inField = true;
    if (code === 'FS' || code === 'XZ' || code === 'XA') inField = false;
    if (isAlone || code === 'FS' || code === 'XZ') newLine();
  }
  const rest = zpl.slice(end).trim();
  if (rest) {
    newLine();
    add(rest);
  }
  return `${lines.filter(Boolean).join('\n')}\n`;
}
