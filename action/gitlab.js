/** Checks ZPL files in GitLab CI, see templates/zpl-check.yml. The Docker image of the web app has it. */
const fs = require('fs');
const path = require('path');
const { checkFiles, isFailure, readCheckInputs } = require('./check');
const { codeQuality, describeCounts, logLine, toNotes } = require('./report');

const REPORT = 'gl-code-quality-report.json'; // also in the template

async function run() {
  const { files: patterns, failOn, paper } = readCheckInputs();
  if (!patterns.length) throw new Error('files is empty. Set it to a pattern such as labels/**/*.zpl');

  const folder = process.env.CI_PROJECT_DIR || process.cwd();
  const { files, problems, skipped } = await checkFiles(folder, patterns, paper);
  for (const problem of [...problems, ...toNotes(skipped)]) console.log(logLine(problem));
  console.log(describeCounts(files, problems, skipped));
  fs.writeFileSync(path.join(folder, REPORT), JSON.stringify(codeQuality(problems), null, 2));
  if (isFailure(problems, failOn)) process.exitCode = 1;
}

run().catch((err) => {
  console.log(`error: ${err.message}`);
  process.exitCode = 1;
});
