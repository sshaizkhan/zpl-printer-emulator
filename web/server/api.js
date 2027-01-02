const express = require('express');
const {
  comparePng,
  describeCommands,
  findRecordingProblem,
  listProblems,
  profiles,
  readLabel,
  replay,
} = require('../../core');
const { MAX_LABELS } = require('./hosted-printer');
const { HttpError } = require('./http-error');
const { dataUrl, renderPreview } = require('./preview');

const MAX_WAIT_MS = 60000;
const DEFAULT_WAIT_MS = 10000;
const MAX_BODY = '10mb';
const MAX_PIECES = 500;
const IGNORABLE = ['image', 'status', 'error', 'reply'];
const MAX_DOTS = 24000; // 1 m at 600 dpi

const fromDataUrl = (url) => Buffer.from(url.split(',')[1], 'base64');

// Tests would believe that a misspelled name counts
function takeOnly(given, ...known) {
  const unknown = Object.keys(given ?? {}).find((name) => !known.includes(name));
  if (unknown !== undefined) {
    throw new HttpError(400, `There is no ${JSON.stringify(unknown)} here, only ${known.join(', ')}`);
  }
  return given ?? {};
}

/** The ZPL that was sent as text/plain, as a Buffer because it can have binary images. */
function requireZpl(body) {
  if (!Buffer.isBuffer(body) || !body.toString('latin1').trim()) {
    throw new HttpError(400, 'No ZPL data provided (send it as text/plain)');
  }
  return body;
}

// Tests would believe that another value counts too
function readFlag(value, name) {
  if (value === undefined || value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  throw new HttpError(400, `${name} must be true or false, not ${JSON.stringify(value)}`);
}

function readFilter(query, ...others) {
  const filter = takeOnly(query, 'text', 'barcode', ...others);
  for (const name of ['text', 'barcode'])
    if (Array.isArray(filter[name])) throw new HttpError(400, `${name} must be given once`);
  return filter;
}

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
  const filter = readFilter(query, 'count', 'timeout');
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
      const labels = printer.findLabels(filter);
      if (labels.length >= count) finish(resolve, labels);
    };
    const onRemoved = () => finish(reject, new HttpError(404, 'Printer was removed'));
    const onTimeout = () => {
      const found = printer.findLabels(filter).length;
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
  const tolerance = Number(takeOnly(query, 'tolerance').tolerance ?? 0);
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

function replayRecording(recording, query) {
  const { ignore: ignored } = takeOnly(query, 'ignore');
  const problem = findRecordingProblem(recording);
  if (problem) throw new HttpError(400, problem);
  const ignore = ignored ? String(ignored).split(',') : [];
  if (!ignore.every((name) => IGNORABLE.includes(name))) {
    throw new HttpError(400, `ignore can have ${IGNORABLE.join(', ')}`);
  }
  return replay(recording, { ignore });
}

// Without this, a body of another type would be ignored, and the answer would be that all is well
function requireJson(req, res, next) {
  const { 'content-length': length, 'transfer-encoding': encoding } = req.headers;
  const hasBody = !!encoding || Number(length) > 0;
  if (hasBody && !req.is('application/json')) {
    throw new HttpError(400, 'The body must be JSON (send it with the header Content-Type: application/json)');
  }
  next();
}

/** The routes of the HTTP API, see docs/api.md. */
function createApi(printers, { labelaryUrl, login }) {
  const api = express.Router();

  // Everybody can use these. All other routes are below the check.
  api.get('/health', (req, res) => res.json({ status: 'ok' }));
  api.get('/login', (req, res) => res.json({ required: login.required, loggedIn: login.isLoggedIn(req) }));
  api.post('/login', requireJson, express.json(), (req, res) => {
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

  api.use(express.json({ limit: MAX_BODY })); // the designer sends images
  api.use(express.raw({ type: 'text/plain', limit: MAX_BODY }));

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

  const postJson = (path, handler) => route('post', path, handler, requireJson);

  api.get(
    '/printers',
    answer(() => printers.summary())
  );
  api.post(
    '/printers',
    requireJson,
    answer(async (req) => ({ success: true, printer: (await printers.add(takeOnly(req.body, 'name').name)).settings }))
  );
  api.delete(
    '/printers/:printerId',
    answer((req) => {
      printers.remove(req.params.printerId);
      return { success: true };
    })
  );

  route('get', '/config', ({ settings }) => settings);
  postJson('/config', async (printer, { body }) => {
    await printer.configure(body);
    return { success: true, configs: printer.settings };
  });

  route('post', '/tcp/start', async (printer) => {
    await printer.start();
    return { success: true };
  });
  route('post', '/tcp/stop', async (printer) => {
    await printer.stop();
    return { success: true };
  });

  route('get', '/status', ({ currentStatus }) => currentStatus);

  // What somebody does at a real printer
  postJson('/roll', (printer, { body }) => {
    const { labels, left } = takeOnly(body, 'labels', 'left');
    printer.refill(labels, left);
    return { success: true, ...printer.printStatus };
  });
  postJson('/label-taken', (printer, { body }) => {
    printer.takeLabel(takeOnly(body, 'labelId').labelId);
    return { success: true, ...printer.printStatus };
  });
  route('post', '/start-print', (printer) => {
    printer.startPrint();
    return { success: true, ...printer.printStatus };
  });

  route('get', '/scenario', ({ scenario }) => scenario);
  postJson('/scenario', (printer, { body }) => {
    printer.runScenario(body);
    return printer.scenario;
  });
  route('delete', '/scenario', (printer) => {
    printer.cancelScenario();
    return printer.scenario;
  });

  route('get', '/diagnostics', (printer, { query }) =>
    printer.diagnostics(wholeNumber(takeOnly(query, 'after'), 'after', 0, 0, Number.MAX_SAFE_INTEGER))
  );
  postJson('/diagnostics', (printer, { body }) => {
    printer.timeline.keepsData = readFlag(takeOnly(body, 'data').data, 'data');
    return { success: true, data: printer.timeline.keepsData };
  });
  route('delete', '/diagnostics', (printer) => {
    printer.timeline.clear();
    return { success: true };
  });
  postJson('/recording', (printer, { body }) => {
    printer.startRecording({ redacted: !readFlag(takeOnly(body, 'data').data, 'data') });
    return printer.recorder.summary;
  });
  route('get', '/recording', (printer) => printer.recording);
  route('delete', '/recording', (printer) => {
    printer.removeRecording();
    return { success: true };
  });
  // With a new printer, so it needs none of the others
  api.post(
    '/replay',
    requireJson,
    answer(({ body, query }) => replayRecording(body, query))
  );

  // ?escapes=true: the ZPL is copied from source code, with line breaks as \n
  const escapesOf = (query) => ({ escapes: readFlag(takeOnly(query, 'escapes').escapes, 'escapes') });
  route('post', '/print', async (printer, { body, query }) => {
    const response = await printer.print(requireZpl(body), escapesOf(query));
    return { success: true, response, ...printer.printStatus };
  });

  route('post', '/check', async (printer, { body, query }) => {
    const result = await printer.inspect(requireZpl(body), escapesOf(query));
    return { problems: listProblems(result), skipped: result.skipped };
  });

  route('get', '/files', (printer) => printer.files);

  api.get('/profiles', (req, res) => res.json(profiles));
  api.get('/commands', (req, res) => res.json(describeCommands()));

  // Used by the label designer: draws fields one by one, and tells where a ^FT without coordinates is
  const readSize = ({ width, height }) => {
    const isSize = (dots) => Number.isInteger(dots) && dots > 0 && dots <= MAX_DOTS;
    if (!isSize(width) || !isSize(height)) throw new HttpError(400, `width and height must be 1 to ${MAX_DOTS} dots`);
    return { width, height };
  };
  postJson('/draw', async (printer, { body }) => {
    const { zpl, ...size } = body ?? {};
    if (!Array.isArray(zpl) || zpl.length > MAX_PIECES || !zpl.every((label) => typeof label === 'string')) {
      throw new HttpError(400, `zpl must be a list of up to ${MAX_PIECES} labels`);
    }
    return { pieces: await printer.draw(zpl, readSize(size)) };
  });
  postJson('/place', async (printer, { body }) => {
    const zpl = requireText(body?.zpl, 'No ZPL data provided');
    return { zpl: await printer.place(zpl, readSize(body)) };
  });

  route('get', '/labels', (printer, { query }) => printer.findLabels(readFilter(query)));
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
  route('get', '/labels/:labelId/scan', (printer, { params }) => {
    const { image, fields } = printer.getLabel(params.labelId);
    return readLabel(fromDataUrl(image), fields);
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
    requireJson,
    answer(async ({ body }) => {
      const zpl = requireText(body?.zpl, 'No ZPL data provided');
      return { image: await renderPreview(zpl, body, labelaryUrl), zpl };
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
