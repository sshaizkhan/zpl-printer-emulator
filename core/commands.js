/**
 * Commands that the printer itself handles: finds them in the received data and builds the replies.
 */
const { isTruthy } = require('./faults');
const replies = require('./replies');
const { SgdSettings } = require('./sgd');

const COMMANDS = new RegExp(
  '(' +
    [
      '~HQ[A-Z]{0,2}',
      '~(?:HS|HI|HM|WC|WD|JA|PP|PS)',
      '\\^HH',
      '\\^HW[^~^]*',
      '! U1\\s+(?:getvar|setvar|do)\\s+"[^"\\r\\n]*"(?:[ \\t]+"[^"\\r\\n]*")?(?:\\r?\\n|\\s)?',
    ].join('|') +
    ')',
  'i'
);

// These Set-Get-Do commands are the same as a tilde command
const SGD_ALIASES = new Map([['device.pause', '~PP'], ['device.unpause', '~PS']]);

function normalize(command) {
  if (!command.startsWith('!')) return command.toUpperCase();
  const [, name] = /^! U1\s+(?:setvar|do)\s+"([^"]*)"\s+"[^"]*"\s$/i.exec(command.replace(/\r\n$/, '\n')) || [];
  return SGD_ALIASES.get(name) || command;
}

class ZplCommands {
  // configs is the live settings object of the printer; it is read on every command
  constructor(configs = {}) {
    this.configs = configs;
    this.sgd = new SgdSettings(configs);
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
   * command that is ignored, or null when the command is switched off.
   * waiting is the number of labels that have not been printed yet, and odometer what
   * has been printed since the start.
   */
  run(cmd, { waiting = 0, odometer = { labels: 0, inches: 0 } } = {}) {
    if (cmd.startsWith('!')) {
      return this.sgd.run(cmd, { odometer, hostStatus: () => this.getHostStatus(waiting) });
    }
    if (cmd.startsWith('^HW')) return { response: replies.directory(cmd.slice(3)) };
    switch (cmd) {
      case '~HS':
        return { response: this.getHostStatus(waiting).map((line) => `\x02${line}\x03\r\n`).join('') };
      case '~HQES': return isTruthy(this.configs.disableHqes) ? null : { response: this.getHostQueryErrorStatus() };
      case '~HI': return { response: `\x02${replies.hostIdentification(this.configs)}\x03\r\n` };
      case '~HM': return { response: replies.memory() };
      case '^HH': return { response: replies.configuration(this.configs, (name) => this.sgd.get(name)) };
      case '~WC': return { response: this.getPrinterConfig() };
      case '~WD': return { response: this.getPrinterDirectory() };
      case '~JA': return { message: 'All pending formats cancelled' };
      case '~PP':
        this.configs.zplPrinterPaused = true;
        return { message: 'Printer paused' };
      case '~PS':
        this.configs.zplPrinterPaused = false;
        return { message: 'Printing resumed' };
      default: {
        const response = replies.hostQuery(cmd.slice(3), this.configs, odometer);
        return response ? { response } : { message: 'Ignored: there is no such report' };
      }
    }
  }

  /**
   * ~HS - Host Status Return
   * Returns 3 comma-separated strings. ~HS frames each with STX/ETX.
   *
   * String 1: Communication/general status
   * String 2: Paper/ribbon/head status flags
   * String 3: Additional printer info
   */
  getHostStatus(waiting = 0) {
    const c = this.configs;
    const t = isTruthy;

    // String 1: General printer status
    // Fields: comm_settings, paper_out, pause, label_length, formats_in_buffer,
    //         buffer_full, comm_diag_mode, partial_format, unused, corrupt_ram,
    //         under_temp, over_temp
    const paperOut = t(c.zplPaperOut) ? 1 : 0;
    const paused = t(c.zplPrinterPaused) ? 1 : 0;
    const string1 = [
      '030',        // Communication settings (baud/data/stop/parity)
      paperOut,     // Paper out flag
      paused,       // Pause flag
      String(Math.min(replies.labelDots(c).height, 9999)).padStart(4, '0'), // Label length in dots
      String(Math.min(waiting, 999)).padStart(3, '0'), // Number of formats in receive buffer
      '0',          // Buffer full flag
      '0',          // Communication diagnostics mode
      '0',          // Partial format flag
      '000',        // Unused
      '0',          // Corrupt RAM flag
      '0',          // Under temperature flag
      t(c.zplHeadTooHot) ? '1' : '0'   // Over temperature flag
    ].join(',');

    // String 2: Function/status flags
    // Fields: function_settings, unused, head_up, ribbon_out, thermal_transfer,
    //         print_mode, print_width_mode, label_waiting, labels_remaining,
    //         format_while_printing, graphics_stored
    const headOpen = t(c.zplHeadOpen) ? 1 : 0;
    const ribbonOut = t(c.zplRibbonOut) ? 1 : 0;
    const thermalTransfer = this.sgd.get('ezpl.print_method') === 'thermal trans' ? 1 : 0;
    const continuous = this.sgd.get('ezpl.media_type') === 'continuous' ? 128 : 0;
    const string2 = [
      String(continuous + thermalTransfer).padStart(3, '0'), // Function settings: bit 7 media type, bit 0 print method
      '0',          // Unused
      headOpen,     // Head up (open) flag
      ribbonOut,    // Ribbon out flag
      thermalTransfer, // Thermal transfer mode
      '2',          // Print mode (tear-off)
      '0',          // Print width mode
      '0',          // Label waiting flag
      '00000000',   // Labels remaining in batch
      '1',          // Format while printing (always 1)
      '000'         // Number of graphic images stored
    ].join(',');

    // String 3: Additional info
    // Fields: password, static_ram_installed
    const string3 = [
      '0000',       // Password
      '0'           // Static RAM installed
    ].join(',');

    return [string1, string2, string3];
  }

  /**
   * ~HQES - Host Query Error Status
   * Returns printer status with error and warning bitmask flags.
   *
   * Response format:
   *   STX PRINTER STATUS CR LF
   *       ERRORS:         f xxxxxxxx xxxxxxxx CR LF
   *       WARNINGS:       f xxxxxxxx xxxxxxxx ETX
   *   where f is 1 if any flag is set, and 0 otherwise
   *
   * Error flags (second hex group):
   *   Bit 0 (0x01): Media Out
   *   Bit 1 (0x02): Ribbon Out
   *   Bit 2 (0x04): Head Open
   *   Bit 3 (0x08): Cutter Fault
   *   Bit 4 (0x10): Printhead Over-Temperature
   *   Bit 5 (0x20): Motor Over-Temperature
   *   Bit 6 (0x40): Bad Printhead Element
   *   Bit 7 (0x80): Printhead Detection Error
   *   Bit 16 (0x10000): Paused
   *
   * Warning flags (second hex group):
   *   Bit 0 (0x01): Need to Calibrate Media
   *   Bit 1 (0x02): Clean Printhead
   *   Bit 2 (0x04): Replace Printhead
   *   Bit 3 (0x08): Paper-near-end Sensor
   */
  getHostQueryErrorStatus() {
    const c = this.configs;
    const t = isTruthy;

    // Build error flags bitmask
    let errorFlags = 0;
    if (t(c.hqesMediaOut))                errorFlags |= 0x00000001;
    if (t(c.hqesRibbonOut))               errorFlags |= 0x00000002;
    if (t(c.hqesHeadOpen))                errorFlags |= 0x00000004;
    if (t(c.hqesCutterFault))             errorFlags |= 0x00000008;
    if (t(c.hqesPrintheadOverTemp))       errorFlags |= 0x00000010;
    if (t(c.hqesMotorOverTemp))           errorFlags |= 0x00000020;
    if (t(c.hqesBadPrintheadElement))     errorFlags |= 0x00000040;
    if (t(c.hqesPrintheadDetectionError)) errorFlags |= 0x00000080;
    if (t(c.zplPrinterPaused))            errorFlags |= 0x00010000;

    // Build warning flags bitmask (per Zebra spec)
    let warningFlags = 0;
    if (t(c.hqesMediaNearEnd))      warningFlags |= 0x00000008;  // Bit 3: Paper-near-end Sensor
    if (t(c.hqesRibbonNearEnd))     warningFlags |= 0x00000001;  // Bit 0: Need to Calibrate Media (reusing for ribbon)
    if (t(c.hqesReplacePrinthead))  warningFlags |= 0x00000004;  // Bit 2: Replace Printhead
    if (t(c.hqesCleanPrinthead))    warningFlags |= 0x00000002;  // Bit 1: Clean Printhead

    const line = (label, flags) =>
      `${label.padEnd(16)}${flags ? 1 : 0} 00000000 ${flags.toString(16).toUpperCase().padStart(8, '0')}`;
    return replies.frame(['PRINTER STATUS', line('ERRORS:', errorFlags), line('WARNINGS:', warningFlags)]);
  }

  getPrinterConfig() {
    return '^XA^MMT^PR5,5,5^MD0^LH0,0^JMA^XZ';
  }

  getPrinterDirectory() {
    return (
      '\x02R:FILE1.ZPL,1024\r\n' +
      'R:LABEL.ZPL,512\r\n' +
      'R:LOGO.GRF,8192\r\n\x03\r\n'
    );
  }
}

module.exports = { ZplCommands };
