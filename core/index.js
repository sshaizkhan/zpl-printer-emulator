const { VirtualPrinter } = require('./printer');
const { ZplCommands, isTruthy } = require('./commands');
const { describe: describeFaults } = require('./faults');
const { render } = require('./render');
const defaults = require('./defaults');

module.exports = { VirtualPrinter, describeFaults, ZplCommands, defaults, isTruthy, render };
