/** What the editor knows about ZPL, without VS Code: offsets are those of the text. */
import commands from '../../core/check/commands.js';
import { tokenize } from '../../core/designer/parse.mjs';
import { GROUPS } from '../../web/client/src/examples/index.js';

const PAGES = 'https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/examples';
const GUIDE = 'https://docs.zebra.com/us/en/printers/software/zpl-pg.html';
// What people type most comes first
const COMMON = ['^XA', '^XZ', '^FO', '^FD', '^FS', '^A', '^BC', '^BQ', '^BY', '^CF', '^FB', '^GB', '^PQ'];

const COMMANDS = new Map(commands.describeCommands().map((command) => [command.name, command]));
const EXAMPLES = new Map(
  GROUPS.flatMap(({ id, examples }) =>
    examples.map((example) => [example.command, { ...example, page: `${PAGES}/${id}.md#${example.id}` }])
  )
);

/** Explains a command in Markdown, or returns null. */
export function explain(name) {
  const command = COMMANDS.get(name);
  if (!command) return null;
  const { label, parameters } = command;
  const example = EXAMPLES.get(name);
  if (!example) {
    const list = parameters.map((parameter) => `- **${parameter.name}**: ${parameter.expected}`);
    return [`**${name}** ${label ?? ''}`.trim(), list.join('\n'), `[Zebra's programming guide](${GUIDE})`]
      .filter(Boolean)
      .join('\n\n');
  }
  const { format, summary, when, parts, page } = example;
  return [
    `**${name}** ${example.name}`,
    format && `\`${format}\``,
    summary,
    Object.values(parts)
      .map((part) => `- **${part.name}**: ${part.text}`)
      .join('\n'),
    when,
    `[Watch an example](${page})`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The commands that start with the prefix ^ or ~, or null if none is typed at this offset: { start, commands }. */
export function complete(text, offset) {
  const [typed] = /[\^~][A-Z0-9@]{0,2}$/i.exec(text.slice(Math.max(offset - 3, 0), offset)) ?? [];
  if (!typed) return null;
  const found = [...COMMANDS.values()].filter(({ name, label }) => label && name[0] === typed[0]);
  return {
    start: offset - typed.length,
    commands: found.map(({ name, label }) => ({
      name,
      label,
      order: COMMON.includes(name) ? String.fromCharCode(33 + COMMON.indexOf(name)) : name,
    })),
  };
}

/** The command whose name is at this offset: { name, start, end } or undefined. */
export function commandAt(text, offset) {
  const token = tokenize(text).find(({ start, end }) => offset >= start && offset <= end);
  if (!token || offset > token.start + token.name.length) return undefined;
  return { name: token.name, start: token.start, end: token.start + token.name.length };
}

/** The parameters of the command at this offset: { label, parameters: [{ range, text }], active } or null. */
export function parametersAt(text, offset) {
  const token = tokenize(text).findLast(({ start, name }) => offset >= start + name.length);
  const parameters = COMMANDS.get(token?.name)?.parameters;
  // Line breaks do not belong to the command
  if (!parameters?.length || offset > token.end) return null;
  let label = token.name;
  const described = parameters.map(({ name, expected }, i) => {
    if (i) label += ', ';
    const range = [label.length, label.length + name.length];
    label += name;
    return { range, text: expected };
  });
  const active = text.slice(token.start + token.name.length, offset).split(',').length - 1;
  return active < parameters.length ? { label, parameters: described, active } : null;
}
