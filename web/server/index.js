const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server: SocketIO } = require('socket.io');
const cors = require('cors');
const { VirtualPrinter, defaults: printerDefaults, describeFaults, render } = require('../../core');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.text({ type: 'text/plain', limit: '10mb' }));

const httpServer = http.createServer(app);
const io = new SocketIO(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

// ── State ────────────────────────────────────────────────────────────
const defaults = { ...printerDefaults, path: '/tmp/labels' };

const CONFIG_DIR = process.env.CONFIG_DIR || __dirname;
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const LABELARY_URL = process.env.LABELARY_URL; // unset: labels are rendered offline

// Managed by the server itself; clients must not overwrite them with stale copies
const SERVER_MANAGED_KEYS = ['isOn', 'counter'];

function generatePrinterId() {
  return 'printer-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));

      // Migration: old flat config → new multi-printer format
      if (!data.printers) {
        const printer = { id: 'printer-1', name: 'Printer 1', ...defaults, ...data };
        return { printers: [printer], activePrinterId: 'printer-1' };
      }

      // Ensure each printer has all default keys
      data.printers = data.printers.map((p) => ({ ...defaults, ...p }));
      return data;
    }
  } catch (e) {
    console.error('Failed to load config:', e.message);
  }
  return {
    printers: [{ id: 'printer-1', name: 'Printer 1', ...defaults }],
    activePrinterId: 'printer-1',
  };
}

function saveConfig() {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(state, null, 2));
  } catch (e) {
    console.error('Failed to save config:', e.message);
  }
}

let state = loadConfig();

// Per-printer runtime state
const virtualPrinters = {}; // printerId → VirtualPrinter
const labelHistories = {};  // printerId → label[]

const MAX_LABELS = 50;

// ── Helpers ──────────────────────────────────────────────────────────
function getPrinter(printerId) {
  return state.printers.find((p) => p.id === printerId);
}

function getNextAvailablePort() {
  const usedPorts = state.printers.map((p) => parseInt(p.port));
  let port = 9100;
  while (usedPorts.includes(port)) port++;
  return String(port);
}

function emitNotification(text, type = 'info', printerId = null) {
  io.emit('notification', { text, type, timestamp: Date.now(), printerId });
}

function getTcpStatuses() {
  return Object.fromEntries(
    state.printers.map((p) => [
      p.id,
      { running: virtualPrinters[p.id].running, host: p.host, port: p.port },
    ])
  );
}

// Tells whether a printer prints, or which faults hold its labels
function getPrintStatus({ waiting, heldBy }) {
  return { waiting, heldBy, reason: describeFaults(heldBy) };
}

function getPrintStatuses() {
  return Object.fromEntries(
    state.printers.map((p) => [p.id, getPrintStatus(virtualPrinters[p.id].status)])
  );
}

// ── Virtual printers ────────────────────────────────────────────────
function addVirtualPrinter(printer) {
  const printerId = printer.id;
  const vp = new VirtualPrinter(printer, { labelaryUrl: LABELARY_URL, savePath: defaults.path });
  virtualPrinters[printerId] = vp;
  labelHistories[printerId] = [];
  const say = (text, type) => emitNotification(text, type, printerId);

  vp.on('started', () => {
    say(`TCP Printer "${printer.name}" started on ${printer.host}:${printer.port}`, 'success');
    io.emit('tcp-status', { printerId, running: true, host: printer.host, port: printer.port });
  });
  vp.on('stopped', () => {
    say(`TCP Printer "${printer.name}" stopped`, 'info');
    io.emit('tcp-status', { printerId, running: false });
  });
  vp.on('server-error', (err) => {
    say(`TCP Server error on "${printer.name}": ${err.message}`, 'error');
    io.emit('tcp-status', { printerId, running: false, error: err.message });
  });
  vp.on('connected', (client) => {
    console.log(`TCP CONNECTED [${printer.name}]:`, client);
    io.emit('tcp-connection', { printerId, client, event: 'connected' });
  });
  vp.on('disconnected', (client) => {
    io.emit('tcp-connection', { printerId, client, event: 'disconnected' });
  });
  vp.on('command', ({ command, message }) => {
    if (message) say(`Command ${command} executed: ${message}`, 'info');
    if (['~PP', '~PS'].includes(command)) io.emit('config-updated', { printerId, configs: printer });
  });
  vp.on('label', ({ zpl, image, width, height }) => {
    const label = {
      id: Date.now() + '-' + Math.random().toString(36).substr(2, 9),
      image: `data:image/png;base64,${image.toString('base64')}`,
      zpl,
      timestamp: new Date().toISOString(),
      width,
      height,
      printerId,
    };
    labelHistories[printerId] = [label, ...labelHistories[printerId]].slice(0, MAX_LABELS);
    io.emit('label', label);
    say('Label rendered successfully', 'success');
  });
  vp.on('render-error', (err) => {
    console.error('Render error:', err.message);
    say(`Render error: ${err.message}`, 'error');
  });
  vp.on('status', (status) => {
    io.emit('print-status', { printerId, ...getPrintStatus(status) });
  });
  vp.on('saved', ({ fileName }) => say(`Label ${fileName} saved`, 'success'));
  vp.on('save-error', (err) => say(`Save error: ${err.message}`, 'error'));
  vp.on('config-changed', saveConfig);
}

state.printers.forEach(addVirtualPrinter);

// ── Request handlers shared by both API generations ─────────────────
async function handleConfigUpdate(printer, req, res) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const updates = {};
  for (const key of ['name', ...Object.keys(defaults)]) {
    if (body[key] !== undefined && !SERVER_MANAGED_KEYS.includes(key)) updates[key] = body[key];
  }

  if (updates.port !== undefined) {
    const port = Number(updates.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return res.status(400).json({ error: 'Port must be a whole number between 1 and 65535' });
    }
    updates.port = String(port);
  }

  const vp = virtualPrinters[printer.id];
  const wasRunning = vp.running;
  const oldPort = printer.port;
  const oldHost = printer.host;

  Object.assign(printer, updates);
  saveConfig();

  if (wasRunning && (oldPort !== printer.port || oldHost !== printer.host)) {
    vp.stop();
    await vp.start();
  }

  vp.update();

  io.emit('config-updated', { printerId: printer.id, configs: printer });
  res.json({ success: true, configs: printer });
}

async function handleTcpStart(printer, res) {
  const error = await virtualPrinters[printer.id].start();
  if (error) return res.status(409).json({ success: false, error });
  printer.isOn = true;
  saveConfig();
  res.json({ success: true });
}

function handleTcpStop(printer, res) {
  virtualPrinters[printer.id].stop();
  printer.isOn = false;
  saveConfig();
  res.json({ success: true });
}

async function handlePrint(printer, req, res) {
  try {
    const zplData = req.body;
    if (typeof zplData !== 'string' || !zplData.trim()) {
      return res.status(400).json({ error: 'No ZPL data provided (send it as text/plain)' });
    }

    const processed = zplData
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '\r')
      .replace(/\\b/g, '\b');

    let response = '';
    await virtualPrinters[printer.id].receive(processed, (reply) => (response = reply.toString()));
    res.json({ success: true, response, ...getPrintStatus(virtualPrinters[printer.id].status) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

// ── REST API: Multi-printer endpoints ───────────────────────────────
app.get('/api/printers', (req, res) => {
  res.json({
    printers: state.printers,
    activePrinterId: state.activePrinterId,
    tcpStatuses: getTcpStatuses(),
    printStatuses: getPrintStatuses(),
  });
});

app.post('/api/printers', (req, res) => {
  const id = generatePrinterId();
  const port = getNextAvailablePort();
  const name = req.body.name || `Printer ${state.printers.length + 1}`;
  const newPrinter = { ...defaults, id, name, port, isOn: false, counter: 0 };

  state.printers.push(newPrinter);
  addVirtualPrinter(newPrinter);
  saveConfig();

  io.emit('printers-updated', { printers: state.printers });
  res.json({ success: true, printer: newPrinter });
});

app.delete('/api/printers/:printerId', (req, res) => {
  const { printerId } = req.params;
  if (state.printers.length <= 1) {
    return res.status(400).json({ error: 'Cannot remove the last printer' });
  }

  if (!virtualPrinters[printerId]) return res.status(404).json({ error: 'Printer not found' });

  virtualPrinters[printerId].remove();
  delete virtualPrinters[printerId];
  state.printers = state.printers.filter((p) => p.id !== printerId);
  delete labelHistories[printerId];

  if (state.activePrinterId === printerId) {
    state.activePrinterId = state.printers[0].id;
  }
  saveConfig();

  io.emit('printers-updated', { printers: state.printers });
  res.json({ success: true });
});

app.get('/api/printers/:printerId/config', (req, res) => {
  const printer = getPrinter(req.params.printerId);
  if (!printer) return res.status(404).json({ error: 'Printer not found' });
  res.json(printer);
});

app.post('/api/printers/:printerId/config', (req, res) => {
  const printer = getPrinter(req.params.printerId);
  if (!printer) return res.status(404).json({ error: 'Printer not found' });
  return handleConfigUpdate(printer, req, res);
});

app.post('/api/printers/:printerId/tcp/start', (req, res) => {
  const printer = getPrinter(req.params.printerId);
  if (!printer) return res.status(404).json({ error: 'Printer not found' });
  return handleTcpStart(printer, res);
});

app.post('/api/printers/:printerId/tcp/stop', (req, res) => {
  const printer = getPrinter(req.params.printerId);
  if (!printer) return res.status(404).json({ error: 'Printer not found' });
  return handleTcpStop(printer, res);
});

app.get('/api/printers/:printerId/status', (req, res) => {
  const printer = getPrinter(req.params.printerId);
  if (!printer) return res.status(404).json({ error: 'Printer not found' });
  res.json(getPrintStatus(virtualPrinters[printer.id].status));
});

app.get('/api/printers/:printerId/labels', (req, res) => {
  res.json(labelHistories[req.params.printerId] || []);
});

app.delete('/api/printers/:printerId/labels', (req, res) => {
  const { printerId } = req.params;
  const count = (labelHistories[printerId] || []).length;
  labelHistories[printerId] = [];
  io.emit('labels-cleared', { printerId });
  res.json({ success: true, removed: count });
});

app.delete('/api/printers/:printerId/labels/:labelId', (req, res) => {
  const { printerId, labelId } = req.params;
  const labels = labelHistories[printerId] || [];
  const idx = labels.findIndex((l) => l.id === labelId);
  if (idx === -1) return res.status(404).json({ error: 'Label not found' });
  labels.splice(idx, 1);
  io.emit('label-removed', { printerId, labelId });
  res.json({ success: true });
});

app.post('/api/printers/:printerId/print', (req, res) => {
  const printer = getPrinter(req.params.printerId);
  if (!printer) return res.status(404).json({ error: 'Printer not found' });
  return handlePrint(printer, req, res);
});

// ── Backward-compatible REST API (delegates to first printer) ───────
app.get('/api/config', (req, res) => {
  res.json(state.printers[0] || {});
});

app.post('/api/config', (req, res) => {
  const printer = state.printers[0];
  if (!printer) return res.status(404).json({ error: 'No printers' });
  return handleConfigUpdate(printer, req, res);
});

app.post('/api/tcp/start', (req, res) => {
  const printer = state.printers[0];
  if (!printer) return res.status(404).json({ error: 'No printers' });
  return handleTcpStart(printer, res);
});

app.post('/api/tcp/stop', (req, res) => {
  const printer = state.printers[0];
  if (!printer) return res.status(404).json({ error: 'No printers' });
  return handleTcpStop(printer, res);
});

app.get('/api/status', (req, res) => {
  const printer = state.printers[0];
  if (!printer) return res.status(404).json({ error: 'No printers' });
  res.json(getPrintStatus(virtualPrinters[printer.id].status));
});

app.get('/api/labels', (req, res) => {
  const printer = state.printers[0];
  res.json(printer ? labelHistories[printer.id] || [] : []);
});

app.delete('/api/labels', (req, res) => {
  const printer = state.printers[0];
  if (!printer) return res.json({ success: true, removed: 0 });
  const count = (labelHistories[printer.id] || []).length;
  labelHistories[printer.id] = [];
  io.emit('labels-cleared', { printerId: printer.id });
  res.json({ success: true, removed: count });
});

app.post('/api/print', (req, res) => {
  const printer = state.printers[0];
  if (!printer) return res.status(404).json({ error: 'No printers' });
  return handlePrint(printer, req, res);
});

app.post('/api/render-preview', async (req, res) => {
  try {
    const { zpl, density, width, height, unit } = req.body;
    const buffer = await render(zpl, { density, width, height, unit }, { labelaryUrl: LABELARY_URL });
    const base64 = buffer.toString('base64');
    res.json({ image: `data:image/png;base64,${base64}`, zpl });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── WebSocket ────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('WebSocket client connected:', socket.id);

  // Send full multi-printer state on connect
  socket.emit('printers-state', {
    printers: state.printers,
    activePrinterId: state.activePrinterId,
    tcpStatuses: getTcpStatuses(),
    printStatuses: getPrintStatuses(),
    labelHistories: Object.fromEntries(
      state.printers.map((p) => [p.id, labelHistories[p.id] || []])
    ),
  });

  socket.on('disconnect', () => {
    console.log('WebSocket client disconnected:', socket.id);
  });
});

// ── Serve static files in production ─────────────────────────────────
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api') && !req.path.startsWith('/socket.io')) {
      res.sendFile(path.join(clientDist, 'index.html'));
    }
  });
}

// ── Start ────────────────────────────────────────────────────────────
const HTTP_PORT = process.env.PORT || 4000;
httpServer.listen(HTTP_PORT, '0.0.0.0', () => {
  console.log(`ZPL Printer Web Server running on http://0.0.0.0:${HTTP_PORT}`);

  // Auto-start TCP servers for printers that were previously on
  state.printers.forEach((printer) => {
    if (printer.isOn) {
      virtualPrinters[printer.id].start();
    }
  });
});
