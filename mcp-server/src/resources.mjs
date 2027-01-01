/**
 * What an agent can read without calling a tool: the commands, as get_command_reference has them, the printer profiles
 * and some labels. A URI only selects one of these. It is never a path, and nothing of a user or a printer is here.
 */
import { ResourceNotFoundError } from '@modelcontextprotocol/server';
import { profiles } from '../../core/index.js';
import { cases } from '../../fixtures/tools.json';
import { version } from '../package.json';
import { CONTRACT } from './errors.mjs';
import { commands, describeCommand } from './tools/command-reference.mjs';

const MAX_URI = 200; // characters of a wrong one in the error
const ZPL = 'text/plain';
const JSON_TYPE = 'application/json';

const EXAMPLES = {
  'shipping-broken': 'A shipping label whose barcode is cut off at the right edge',
  'shipping-fixed': 'The same label with the barcode at a place where it can be read',
  'stored-format': 'A format that is stored, and a label that recalls it',
  'several-labels': 'Two labels in one job, with copies and serial numbers',
};

const toJson = (facts) => JSON.stringify({ contract: CONTRACT, version, ...facts });

// ^PS and ~PS are two commands with the same code
const byCode = new Map();
for (const command of commands) {
  const code = command.name.slice(1);
  byCode.set(code, [...(byCode.get(code) ?? []), command]);
}

/** The URI => { mimeType, read } of all that there is. */
const catalog = new Map([
  [
    'zpl://commands',
    {
      mimeType: JSON_TYPE,
      read: () => toJson({ commands: Object.fromEntries(commands.map(({ name, label }) => [name, label])) }),
    },
  ],
  ...[...byCode].map(([code, found]) => [
    `zpl://commands/${code}`,
    { mimeType: JSON_TYPE, read: () => toJson({ commands: found.map(describeCommand) }) },
  ]),
  [
    'zpl://profiles',
    { mimeType: JSON_TYPE, read: () => toJson({ profiles: profiles.map(({ id, name }) => ({ id, name })) }) },
  ],
  ...profiles.map((profile) => [
    `zpl://profiles/${profile.id}`,
    { mimeType: JSON_TYPE, read: () => toJson({ profile }) },
  ]),
  ...Object.keys(EXAMPLES).map((id) => [
    `zpl://examples/${id}`,
    { mimeType: ZPL, read: () => cases.find((each) => each.id === id).zpl },
  ]),
]);

/** Those with a code or ID are only in the templates, so that the list stays short. */
export const resources = [
  {
    uri: 'zpl://commands',
    name: 'commands',
    title: 'ZPL commands',
    description: 'The names of all commands that the emulator knows, and what they are for',
    mimeType: JSON_TYPE,
  },
  {
    uri: 'zpl://profiles',
    name: 'profiles',
    title: 'Printer profiles',
    description: 'The printers that the emulator can stand for',
    mimeType: JSON_TYPE,
  },
  ...Object.entries(EXAMPLES).map(([id, description]) => ({
    uri: `zpl://examples/${id}`,
    name: id,
    title: `Example: ${id}`,
    description,
    mimeType: ZPL,
  })),
];

export const resourceTemplates = [
  {
    uriTemplate: 'zpl://commands/{code}',
    name: 'command',
    title: 'One ZPL command',
    description:
      'Its parameters, an example, and whether the emulator carries it out. The code has no ^ or ~, such as zpl://commands/FO',
    mimeType: JSON_TYPE,
  },
  {
    uriTemplate: 'zpl://profiles/{id}',
    name: 'profile',
    title: 'One printer profile',
    description: 'Its settings, the commands that it does not answer, and whether a real printer was compared',
    mimeType: JSON_TYPE,
  },
];

/** Throws if there is no such resource. */
export function readResource(uri) {
  const found = catalog.get(uri);
  if (!found) {
    const given = uri.slice(0, MAX_URI);
    const message = `There is no resource ${given}. zpl://commands and zpl://profiles list what there is`;
    throw new ResourceNotFoundError(given, message);
  }
  return { contents: [{ uri, mimeType: found.mimeType, text: found.read() }] };
}
