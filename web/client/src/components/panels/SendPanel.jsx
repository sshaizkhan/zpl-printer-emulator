import { useRef, useState } from 'react';
import { FileUp, SendHorizontal } from 'lucide-react';
import { print } from '../../api';
import { unescapeLines } from '../../clipboard';
import { readZpl } from '../../files';
import { HELLO_WORLD, SHIPPING_LABEL } from '../../samples';
import { attempt, useActivePrinter, useStore } from '../../store';
import { useCheck } from '../../useCheck';
import Panel from '../ui/Panel';
import Problems from './Problems';

export default function SendPanel() {
  const printer = useActivePrinter();
  const { id } = printer;
  const zpl = useStore((state) => state.zpl);
  const setZpl = useStore((state) => state.setZpl);
  const activeTab = useStore((state) => state.activeTab);
  const notify = useStore((state) => state.notify);
  const [sending, setSending] = useState(false);
  const [reply, setReply] = useState('');
  const problems = useCheck(printer, zpl);
  const editor = useRef(null);

  // Setting the focus after the selection also scrolls to it
  const selectProblem = ({ start, end }) => {
    editor.current.blur();
    editor.current.setSelectionRange(start, end);
    editor.current.focus();
  };

  const send = async () => {
    if (sending || !zpl.trim()) return;
    setSending(true);
    let response = '';
    const sent = await attempt(async () => (response = await print(id, zpl)), 'Not printed');
    if (sent && !response && activeTab === 'designer') notify('Sent to the printer', 'success'); // it is not in view
    setSending(false);
    setReply(response);
  };

  const loadFile = async ({ target }) => {
    const [file] = target.files;
    target.value = ''; // so that the same file can be loaded again
    if (!file) return;
    const { zpl: text, warning } = await readZpl(file);
    setZpl(text);
    if (warning) notify(`${file.name} ${warning}`, 'warning');
  };

  const paste = (event) => {
    const text = event.clipboardData.getData('text');
    const unescaped = unescapeLines(text);
    if (unescaped === text) return;
    event.preventDefault();
    // The browser inserts it, so that Ctrl + Z works
    document.execCommand('insertText', false, unescaped);
  };

  const sendOnCtrlEnter = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) send();
  };

  return (
    <Panel
      title="Send ZPL"
      onSubmit={send}
      footer={
        <>
          <span className="mr-auto self-center text-xs text-muted">Ctrl + Enter</span>
          <button disabled={sending || !zpl.trim()} className="btn btn-primary">
            <SendHorizontal size={16} />
            {sending ? 'Sending...' : 'Send'}
          </button>
        </>
      }
    >
      <div className="flex min-h-64 flex-1 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setZpl(HELLO_WORLD)} className="btn btn-outline">
            Hello World
          </button>
          <button type="button" onClick={() => setZpl(SHIPPING_LABEL)} className="btn btn-outline">
            Shipping label
          </button>
          <label className="btn btn-outline cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-accent">
            <FileUp size={15} />
            Open file
            <input type="file" className="sr-only" accept=".raw,.bin,.txt,.zpl,.print" onChange={loadFile} />
          </label>
        </div>
        <textarea
          ref={editor}
          aria-label="ZPL"
          value={zpl}
          onChange={(event) => setZpl(event.target.value)}
          onPaste={paste}
          onKeyDown={sendOnCtrlEnter}
          className="field flex-1"
          placeholder={'Labels and commands, such as\n^XA^FO50,50^A0N,60^FDHello^FS^XZ\n~HS'}
          spellCheck={false}
        />
      </div>

      {zpl.trim() && <Problems problems={problems} onSelect={selectProblem} />}

      {reply && (
        <div className="flex-none">
          <h3 className="mb-2 font-medium">Printer reply</h3>
          <pre className="reply max-h-48">{reply.replaceAll('\x02', '<STX>').replaceAll('\x03', '<ETX>')}</pre>
        </div>
      )}
    </Panel>
  );
}
