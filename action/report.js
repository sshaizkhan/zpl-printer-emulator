/** Shows problems in the formats of GitHub Actions and GitLab CI. */
const { createHash } = require('crypto');

const NOT_CHECKED = { layout: 'layout not checked', scan: 'barcode not read' };
const LEVELS = { error: 'error', warning: 'warning', info: 'notice' };

// https://docs.github.com/actions/reference/workflow-commands-for-github-actions
const escapeText = (text) => String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeValue = (text) => escapeText(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

const describe = ({ command, message }) => (command ? `${command}: ${message}` : message);

/** A line that GitHub shows at the place of the problem. */
function annotation({ file, severity, line, column, ...problem }) {
  const place = Object.entries({ file, line, col: column, title: 'ZPL' }).filter(([, value]) => value !== undefined);
  const values = place.map(([name, value]) => `${name}=${escapeValue(value)}`).join(',');
  return `::${LEVELS[severity]} ${values}::${escapeText(describe(problem))}`;
}

const count = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;

function countProblems(problems) {
  // The check only lists some if there are many, and tells how many others there are
  const only = (name) =>
    problems.reduce((sum, { severity, omitted }) => sum + (severity === name) + (omitted?.[name] ?? 0), 0);
  return { errors: only('error'), warnings: only('warning') };
}

function describeCounts(files, problems, skipped = []) {
  const { errors, warnings } = countProblems(problems);
  const left = skipped.length ? `. Not checked: ${count(skipped.length, 'part')}` : '';
  return `${count(files.length, 'file')} checked: ${count(errors, 'error')}, ${count(warnings, 'warning')}${left}`;
}

/** What was not checked, in the same form as the problems, but only for people: no run fails because of it. */
const toNotes = (skipped) => skipped.map((part) => ({ ...part, severity: NOT_CHECKED[part.check] }));

/** Markdown for the page of the run. */
function summary(files, problems, skipped = []) {
  const lines = ['### ZPL', '', describeCounts(files, problems, skipped)];
  const rows = [...problems, ...toNotes(skipped)];
  if (rows.length) lines.push('', '| | Place | Problem |', '|---|---|---|');
  for (const problem of rows) {
    const text = describe(problem)
      .replace(/\s+/g, ' ')
      .replace(/[\\|<`*_~[\]]/g, '\\$&');
    lines.push(`| ${problem.severity} | \`${problem.file}:${problem.line}\` | ${text} |`);
  }
  return `${lines.join('\n')}\n`;
}

/** A line for the log of a GitLab job. */
const logLine = ({ file, severity, line, column, ...problem }) =>
  `${severity}: ${file.replace(/[\r\n]+/g, ' ')}:${line}:${column}: ${describe(problem).replace(/\s+/g, ' ')}`;

/** The report that GitLab shows in a merge request: https://docs.gitlab.com/ci/testing/code_quality/ */
function codeQuality(problems) {
  const severities = { error: 'major', warning: 'minor', info: 'info' };
  const seen = {};
  return problems.map(({ file, severity, line, ...problem }) => {
    const description = describe(problem);
    // Without the line, so that a problem is not a new one when it moves
    const key = JSON.stringify([file, description]);
    seen[key] = (seen[key] ?? 0) + 1;
    return {
      description,
      check_name: 'ZPL',
      fingerprint: createHash('sha256').update(`${key}${seen[key]}`).digest('hex'),
      severity: severities[severity],
      location: { path: file, lines: { begin: line } },
    };
  });
}

module.exports = { annotation, codeQuality, countProblems, describeCounts, logLine, summary, toNotes };
