const express = require('express');
const { defaults, render } = require('../../core');
const { comparePng } = require('./compare');
const { MAX_LABELS } = require('./hosted-printer');
const { HttpError } = require('./http-error');

const MAX_WAIT_MS = 60000;
const DEFAULT_WAIT_MS = 10000;
const MAX_BODY = '10mb';

// The server keeps these itself; clients must not overwrite them with stale copies
const SERVER_MANAGED = ['isOn', 'counter'];
const CONFIGURABLE = ['name', ...Object.keys(defaults).filter((key) => !SERVER_MANAGED.includes(key))];

const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;
const fromDataUrl = (url) => Buffer.from(url.split(',')[1], 'base64');

const requireText = (body, message) => {
  if (typeof body !== 'string' || !body.trim()) throw new HttpError(400, message);
  return body;
};

function wholeNumber(query, name, fallback, min, max) {
  const value = query[name];
  if (value === undefined) return fallback;
  const number = Number(value);
  if (value === '' || !Number.isInteger(number) || number < min || number > max) {
    throw new HttpError(400, `${name} must be a whole number between ${min} and ${max}`);
  }
  return number;
}

// Resolves as soon as enough labels match. Labels that were already printed count too, so
// a test does not have to start waiting before it prints.
function waitForLabels(printer, query, closed) {
  const count = wholeNumber(query, 'count', 1, 1, MAX_LABELS);
  const timeout = wholeNumber(query, 'timeout', DEFAULT_WAIT_MS, 0, MAX_WAIT_MS);

  return new Promise((resolve, reject) => {
    const finish = (settle, value) => {
      clearTimeout(timer);
      printer.off('label', check);
      printer.off('removed', onRemoved);
      settle(value);
    };
    const check = () => {
      const labels = printer.findLabels(query);
      if (labels.length >= count) finish(resolve, labels);
    };
    const onRemoved = () => finish(reject, new HttpError(404, 'Printer was removed'));
    const onTimeout = () => {
      const found = printer.findLabels(query).length;
      const message = `${found} of ${count} matching labels after ${timeout} ms`;
      const { labels, renderErrors, printStatus } = printer;
      finish(reject, new HttpError(408, message, { found, printed: labels.length, renderErrors, ...printStatus }));
    };

    const timer = setTimeout(onTimeout, timeout);
    printer.on('label', check);
    printer.on('removed', onRemoved);
    closed.addEventListener('abort', () => finish(resolve)); // the client gave up
    check();
  });
}

function compareLabel(label, reference, query) {
  const tolerance = Number(query.tolerance ?? 0);
  if (!(tolerance >= 0 && tolerance <= 100)) {
    throw new HttpError(400, 'tolerance must be a percentage between 0 and 100');
  }
  if (!Buffer.isBuffer(reference)) {
    throw new HttpError(400, 'No reference image provided (send it as image/png)');
  }
  try {
    const result = comparePng(fromDataUrl(label.image), reference, tolerance);
    return { ...result, diff: result.diff && dataUrl(result.diff) };
  } catch (err) {
    throw new HttpError(400, err.message);
  }
}

/** The routes of the HTTP API, see docs/api.md. */
function createApi(printers, { labelaryUrl, login }) {
  const api = express.Router();

  // Everybody can use these. All other routes are below the check.
  api.get('/health', (req, res) => res.json({ status: 'ok' }));
  api.get('/login', (req, res) => res.json({ required: login.required, loggedIn: login.isLoggedIn(req) }));
  api.post('/login', express.json(), (req, res) => {
    login.start(req, res);
    res.json({ success: true });
  });
  api.post('/logout', (req, res) => {
    login.stop(req, res);
    res.json({ success: true });
  });
  api.use((req, res, next) => {
    login.check(req);
    next();
  });

  api.use(express.json());
  api.use(express.text({ type: 'text/plain', limit: MAX_BODY }));

  // Answers with what the handler returns, unless it has answered itself
  const answer = (handler) => async (req, res, next) => {
    try {
      const body = await handler(req, res);
      if (!res.headersSent && !res.destroyed) res.json(body);
    } catch (err) {
      next(err);
    }
  };

  // Serves a path for a printer by ID, and for the first printer without one
  const route = (method, path, handler, ...middleware) => {
    const byId = (req, res) => handler(printers.get(req.params.printerId), req, res);
    api[method](`/printers/:printerId${path}`, ...middleware, answer(byId));
    api[method](
      path,
      ...middleware,
      answer((req, res) => handler(printers.first, req, res))
    );
  };

  api.get(
    '/printers',
    answer(() => printers.summary())
  );
  api.post(
    '/printers',
    answer((req) => ({ success: true, printer: printers.add(req.body?.name).settings }))
  );
  api.delete(
    '/printers/:printerId',
    answer((req) => {
      printers.remove(req.params.printerId);
      return { success: true };
    })
  );

  route('get', '/config', ({ settings }) => settings);
  route('post', '/config', async (printer, { body }) => {
    const changes = Object.fromEntries(
      CONFIGURABLE.filter((key) => body?.[key] !== undefined).map((key) => [key, body[key]])
    );
    await printer.configure(changes);
    return { success: true, configs: printer.settings };
  });

  route('post', '/tcp/start', async (printer) => {
    await printer.start();
    return { success: true };
  });
  route('post', '/tcp/stop', (printer) => {
    printer.stop();
    return { success: true };
  });

  route('get', '/status', ({ printStatus }) => printStatus);
  route('post', '/print', async (printer, { body }) => {
    const response = await printer.print(requireText(body, 'No ZPL data provided (send it as text/plain)'));
    return { success: true, response, ...printer.printStatus };
  });

  route('post', '/check', async (printer, { body }) => ({
    problems: await printer.check(requireText(body, 'No ZPL data provided (send it as text/plain)')),
  }));

  route('get', '/labels', (printer, { query }) => printer.findLabels(query));
  route('delete', '/labels', (printer) => ({ success: true, removed: printer.clearLabels() }));
  route('get', '/labels/wait', (printer, { query }, res) => {
    const closed = new AbortController();
    res.on('close', () => closed.abort());
    return waitForLabels(printer, query, closed.signal);
  });
  route('delete', '/labels/:labelId', (printer, { params }) => {
    printer.removeLabel(params.labelId);
    return { success: true };
  });
  route('get', '/labels/:labelId/image.png', (printer, { params }, res) => {
    res.type('png').send(fromDataUrl(printer.getLabel(params.labelId).image));
  });
  route(
    'post',
    '/labels/:labelId/compare',
    (printer, { params, query, body }) => compareLabel(printer.getLabel(params.labelId), body, query),
    express.raw({ type: 'image/png', limit: MAX_BODY })
  );

  // Used by the label designer: renders without printing
  api.post(
    '/render-preview',
    answer(async ({ body }) => {
      const zpl = requireText(body?.zpl, 'No ZPL data provided');
      const image = await render(zpl, { ...defaults, ...body }, { labelaryUrl }).catch((err) => {
        throw new HttpError(422, err.message);
      });
      return { image: dataUrl(image), zpl };
    })
  );

  api.use((req) => {
    throw new HttpError(404, `There is no ${req.method} ${req.baseUrl}${req.path}`);
  });
  // Express recognizes an error handler by its four parameters
  api.use((err, req, res, next) => {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.message, ...err.details });
  });
  return api;
}

module.exports = { createApi };
