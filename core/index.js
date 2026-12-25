const { VirtualPrinter } = require('./printer');
const { ZplCommands, isTruthy } = require('./commands');
const { render } = require('./render');
const defaults = require('./defaults');

module.exports = { VirtualPrinter, ZplCommands, defaults, isTruthy, render };
