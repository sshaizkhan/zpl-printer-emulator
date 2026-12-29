/** Checks ZPL files, for the GitHub Action and for GitLab CI. */
const fs = require('fs');
const path = require('path');
const { UNITS, VirtualPrinter, defaults, parseSettings } = require('../core');
const { findFiles } = require('./find-files');
const { countProblems } = require('./report');

const { env } = process;

function readInput(name, isValid, expected) {
  const value = (env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`] ?? '').trim();
  if (!isValid(value)) throw new Error(`${name} must be ${expected}, not "${value}"`);
  return value;
}
const oneOf = (name, values) => readInput(name, (value) => values.includes(value), values.join(', '));
const size = (name) => readInput(name, (value) => Number(value) > 0, 'a number above 0');

function readCheckInputs() {
  return {
    files: (env.INPUT_FILES ?? '').split('\n').flatMap((line) => line.trim() || []),
    failOn: oneOf('fail-on', ['error', 'warning', 'never']),
    paper: parseSettings(
      {
        width: size('width'),
        height: size('height'),
        unit: UNITS[oneOf('unit', Object.keys(UNITS))],
        density: oneOf('density', ['6', '8', '12', '24']),
      },
      defaults
    ),
  };
}

/** The files below a folder that match the patterns, and the problems in them. */
async function checkFiles(folder, patterns, paper) {
  const files = findFiles(folder, patterns);
  const problems = [];
  for (const file of files) {
    // Each file gets a new printer, without what other files have stored or set
    const printer = new VirtualPrinter({ ...defaults, ...paper });
    const found = await printer.check(fs.readFileSync(path.join(folder, file)), { isAlone: true });
    problems.push(...found.map((problem) => ({ file, ...problem })));
  }
  return { files, problems };
}

function isFailure(problems, failOn) {
  const { errors, warnings } = countProblems(problems);
  return { error: errors, warning: errors + warnings, never: 0 }[failOn] > 0;
}

module.exports = { checkFiles, isFailure, oneOf, readCheckInputs, readInput };
