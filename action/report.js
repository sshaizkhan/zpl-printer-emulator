/** Shows problems in the format of GitHub Actions. */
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
  const only = (severity) => problems.filter((problem) => problem.severity === severity).length;
  return { errors: only('error'), warnings: only('warning') };
}

function describeCounts(files, problems) {
  const { errors, warnings } = countProblems(problems);
  return `${count(files.length, 'file')} checked: ${count(errors, 'error')}, ${count(warnings, 'warning')}`;
}

/** Markdown for the page of the run. */
function summary(files, problems) {
  const lines = ['### ZPL', '', describeCounts(files, problems)];
  if (problems.length) lines.push('', '| | Place | Problem |', '|---|---|---|');
  for (const problem of problems) {
    const text = describe(problem)
      .replace(/\s+/g, ' ')
      .replace(/[\\|<`*_~[\]]/g, '\\$&');
    lines.push(`| ${problem.severity} | \`${problem.file}:${problem.line}\` | ${text} |`);
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { annotation, countProblems, describeCounts, summary };
