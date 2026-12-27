/**
 * Elements that belong together. A comment in each of them has the number of the group, as in ^FXgroup 1, so that
 * it stays in the ZPL and printers ignore it. parse() reads it as the group of a field.
 */
import { addCommand } from './edit.mjs';
import { groupIn, tokenize } from './parse.mjs';

const command = (number) => `^FXgroup ${number}`;
const numbersIn = (fields) => fields.flatMap(({ tokens }) => tokens.map(groupIn)).filter((number) => number !== null);
const nextNumber = (fields) => Math.max(0, ...numbersIn(fields)) + 1;

/** Apply change(result, field) to the fields from the last to the first, so that the others stay where they are. */
const fromTheEnd = (zpl, fields, change) => [...fields].sort((a, b) => b.start - a.start).reduce(change, zpl);

function withoutGroup(zpl, field) {
  return fromTheEnd(
    zpl,
    field.tokens.filter((token) => groupIn(token) !== null),
    (result, { start, end }) => result.slice(0, start) + result.slice(end)
  );
}

export const ungroupFields = (zpl, chosen) => fromTheEnd(zpl, chosen, withoutGroup);

/** Make one group of the chosen fields. Those of other groups leave them. */
export function groupFields(zpl, fields, chosen) {
  const text = command(nextNumber(fields));
  return fromTheEnd(zpl, chosen, (result, field) => {
    const old = field.tokens.find((token) => groupIn(token) !== null);
    if (old) return result.slice(0, old.start) + text + result.slice(old.end);
    const position = field.tokens.findLast(({ code }) => /^F[OT]$/.test(code));
    return position
      ? result.slice(0, position.end) + text + result.slice(position.end)
      : addCommand(result, field, text);
  });
}

/** The indexes of fields, with those of the other fields in their groups. */
export const withGroups = (fields, indexes) => {
  const groups = new Set(indexes.map((index) => fields[index]?.group).filter(Boolean));
  const others = fields.filter(({ index, group }) => groups.has(group) && !indexes.includes(index));
  return [...indexes, ...others.map(({ index }) => index)];
};

/** Split chosen fields into what is aligned as one: [[index in chosen]]. A group counts if all of it is chosen. */
export function unitsOf(fields, chosen) {
  const units = new Map();
  chosen.forEach(({ group, index }, i) => {
    const isWhole = group && fields.every((field) => field.group !== group || chosen.includes(field));
    const key = isWhole ? `group ${group}` : index;
    units.set(key, [...(units.get(key) ?? []), i]);
  });
  return [...units.values()];
}

/** Give copied fields groups of their own, beside those of the fields that are there. copied: the ZPL of each. */
export function regroup(copied, fields) {
  const next = nextNumber(fields);
  const groups = copied.map((text) => tokenize(text).map(groupIn).find(Boolean));
  const numbers = [...new Set(groups.filter(Boolean))];
  return copied.map((text, i) => {
    const token = tokenize(text).find((other) => groupIn(other) !== null);
    if (!token) return text;
    const isAlone = groups.filter((group) => group === groups[i]).length === 1;
    return (
      text.slice(0, token.start) + (isAlone ? '' : command(next + numbers.indexOf(groups[i]))) + text.slice(token.end)
    );
  });
}
