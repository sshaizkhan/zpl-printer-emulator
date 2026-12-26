import { useStore } from './store';

const { setServerState, setPrinters, setSettings, setTcpStatus, setPrintStatus, updateLabels, notify } =
  useStore.getState();

// The events are described in docs/api.md
export const HANDLERS = {
  'printers-state': setServerState,
  'printers-updated': ({ printers }) => setPrinters(printers),
  'config-updated': ({ printerId, configs }) => setSettings(printerId, configs),
  'tcp-status': ({ printerId, ...status }) => setTcpStatus(printerId, status),
  'print-status': ({ printerId, ...status }) => setPrintStatus(printerId, status),
  label: (label) => updateLabels(label.printerId, (labels) => [label, ...labels]),
  'label-removed': ({ printerId, labelId }) =>
    updateLabels(printerId, (labels) => labels.filter(({ id }) => id !== labelId)),
  'labels-cleared': ({ printerId }) => updateLabels(printerId, () => []),
  notification: ({ text, type }) => notify(text, type),
};
