/** Reads and saves the label files of the folder in which the client has started the server. Nothing else can be reached. */
import { readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ToolError } from './errors.mjs';
import { checkLimit } from './limits.mjs';

const NAMES = /\.(?:zpl|zpl2|zplii|prn|lbl|txt)$/i;
const refuse = (message) => {
  throw new ToolError('invalid_arguments', `file: ${message}`);
};

/** The real path of a label file. Links out of the folder are refused, and so is a server without a folder of its own. */
function locate(file) {
  const folder = realpathSync(process.cwd());
  if (folder === path.parse(folder).root)
    refuse('this server was not started in a folder of its own. Send zpl instead');
  let found;
  try {
    found = realpathSync(path.resolve(folder, file));
  } catch {
    return refuse('there is no such file');
  }
  const inside = path.relative(folder, found);
  if (!inside || inside.split(path.sep)[0] === '..' || path.isAbsolute(inside)) {
    refuse('it must be in the folder in which the server was started');
  }
  if (!NAMES.test(found) || !statSync(found).isFile()) refuse('it must be a label, such as label.zpl');
  return found;
}

/** Returns { zpl, save(zpl) }. save() replaces the file at once, so that it never has only a part of a label. */
export function openLabel(file, limits) {
  const found = locate(file);
  const { size, mode } = statSync(found);
  checkLimit(limits, 'inputBytes', size, 'The file has', 'bytes');
  let zpl;
  try {
    zpl = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(found));
  } catch {
    refuse('it is not UTF-8, so it cannot be changed safely');
  }
  const save = (changed) => {
    const copy = `${found}.${process.pid}.tmp`;
    try {
      writeFileSync(copy, changed, { mode, flag: 'wx' });
      renameSync(copy, found);
    } catch {
      rmSync(copy, { force: true });
      throw new ToolError('invalid_arguments', 'file: it cannot be saved. Nothing has changed');
    }
  };
  return { zpl, save };
}
