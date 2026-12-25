const { VirtualPrinter } = require('./printer');
const { ZplCommands } = require('./commands');
const { describe: describeFaults, isTruthy } = require('./faults');
const { render } = require('./render');
const defaults = require('./defaults');

module.exports = { VirtualPrinter, describeFaults, ZplCommands, defaults, isTruthy, render };
