/**
 * Commands that the printer itself handles: finds them in the received data and builds the replies.
 */
const { errorStatus, isTruthy } = require('./faults');
const { Media } = require('./media');
const { Prefixes } = require('./prefixes');
const { isSilent } = require('./profiles');
const replies = require('./replies');
const { SgdSettings } = require('./sgd');

const CONTROL = [
  '~HQ[A-Z]{0,2}',
  '~(?:HS|HI|HM|WC|WD|JA|JR|PP|PS)',
  '! U1\\s+(?:getvar|setvar|do)\\s+"[^"\\r\\n]*"(?:[ \\t]+"[^"\\r\\n]*")?(?:\\r?\\n|\\s)?',
];
const COMMANDS = new RegExp(`(${[...CONTROL, '\\^HH', '\\^HW[^~^]*'].join('|')})`, 'i');
/** One of those that are not part of a label, or space between them. Set its lastIndex to where it has to be. */
const CONTROL_COMMAND = new RegExp(`\\s+|${CONTROL.join('|')}`, 'iy');

// These Set-Get-Do commands are the same as a tilde command
const SGD_ALIASES = new Map([
  ['device.pause', '~PP'],
  ['device.unpause', '~PS'],
]);

function normalize(command) {
  if (!command.startsWith('!')) return command.toUpperCase();
  const [, name] = /^! U1\s+(?:setvar|do)\s+"([^"]*)"\s+"[^"]*"\s$/i.exec(command.replace(/\r\n$/, '\n')) || [];
  return SGD_ALIASES.get(name) || command;
}

class ZplCommands {
  // configs is the live settings object of the printer; it is read on every command
  constructor(configs) {
    this.configs = configs;
    this.sgd = new SgdSettings(configs);
    this.media = new Media(configs, this.sgd);
    this.prefixes = new Prefixes();
  }

  /**
   * Split data at the known commands: label data at even positions, commands at
   * odd ones. They can be concatenated ("~JA~HS") or mixed with labels ("^XA...^XZ~HS").
   */
  split(data) {
    return data.split(COMMANDS).map((part, i) => (i % 2 ? normalize(part) : part));
  }

  /**
   * Run one command. Returns { response } for a query, { message } for an action or a
   * command that is ignored, or null when the printer does not answer it.
   * waiting is the number of formats that have not been printed yet, isFull whether no more fit, copiesLeft what is left
   * of the one that is printing, isPresented whether a label waits to be taken, and odometer what has been printed since the start.
   */
  run(command, { waiting, isFull, copiesLeft, isPresented, odometer, storage }) {
    const { configs, sgd } = this;
    const { dots } = this.media;
    const getSetting = (name) => sgd.get(name);
    const hostStatus = () =>
      replies.hostStatus(configs, getSetting, {
        labelLength: dots.height,
        waiting,
        isFull,
        copiesLeft,
        isPresented,
        graphics: storage.graphics,
      });

    if (isSilent(command, configs)) return null;
    if (command.startsWith('!')) return sgd.run(command, { odometer, hostStatus, storage, dots });
    if (command.startsWith('^HW')) return { response: replies.directory(command.slice(3), storage) };
    switch (command) {
      case '~HS':
        return {
          response: hostStatus()
            .map((line) => `${replies.frame([line])}\r\n`)
            .join(''),
        };
      case '~HQES':
        return isTruthy(configs.disableHqes) ? null : { response: replies.frame(errorStatus(configs)) };
      case '~HI':
        return { response: `${replies.frame([replies.hostIdentification(configs)])}\r\n` };
      case '~HM':
        return { response: replies.memory(storage) };
      case '^HH':
        return { response: replies.configuration(configs, getSetting, dots, this.prefixes.current) };
      case '~WC':
        return { response: replies.SAMPLE_CONFIGURATION };
      case '~WD':
        return { response: replies.SAMPLE_DIRECTORY };
      case '~JA':
        return { message: 'All pending formats cancelled' };
      case '~JR':
        sgd.reset();
        this.media.recall();
        storage.clear('R');
        return { message: 'The printer is reset' };
      case '~PP':
        configs.zplPrinterPaused = true;
        return { message: 'Printer paused' };
      case '~PS':
        configs.zplPrinterPaused = false;
        return { message: 'Printing resumed' };
      default: {
        const response = replies.hostQuery(command.slice(3), configs, odometer);
        return response ? { response } : { message: 'Ignored: there is no such report' };
      }
    }
  }
}

module.exports = { CONTROL_COMMAND, ZplCommands };
