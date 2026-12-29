import { Copy, Download, FilePlus, ImageDown, Link, Printer, Redo2, Share2, Undo2 } from 'lucide-react';
import { copyText } from '../../clipboard';
import { useDesign } from '../../design';
import { useStore } from '../../store';
import Menu from '../ui/Menu';
import { download } from '../../files';
import { IconButton } from './Inspector';

/** The name of the design, and what can be done with all of it. canPrint tells whether any label has elements. onDraw resolves to an image of the label, a Blob. */
export default function DocumentBar({ canPrint, onDraw, onNew, onLink, onPrint }) {
  const { name, zpl, past, future, change, undo, redo, markSaved } = useDesign();
  const notify = useStore((state) => state.notify);

  const save = () => {
    download(new Blob([zpl], { type: 'text/plain' }), name, 'zpl');
    markSaved();
  };
  const saveImage = () =>
    onDraw().then(
      (image) => download(image, name, 'png'),
      (err) => notify(`Not saved: ${err.message}`, 'error')
    );
  const copyImage = async () => {
    const drawn = onDraw();
    try {
      // The promise inside is for Safari, which only allows this at once after a click
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': drawn })]);
      notify('Copied', 'success');
    } catch {
      const problem = await drawn.then(
        () => null,
        (err) => err.message
      );
      if (problem) {
        notify(`Not copied: ${problem}`, 'error');
        return;
      }
      notify('Your browser does not allow copying images on this page. Save it as PNG instead.', 'warning');
    }
  };

  return (
    <div className="flex flex-none flex-wrap items-center gap-x-1 gap-y-1 border-b border-line bg-surface px-3 py-1.5">
      <button onClick={onNew} className="btn h-8 px-2.5">
        <FilePlus size={16} /> New
      </button>
      <button onClick={save} title="Save as a ZPL file" className="btn h-8 px-2.5">
        <Download size={16} /> Save
      </button>
      <input
        aria-label="Name"
        value={name}
        placeholder="Untitled label"
        onChange={({ target }) => change({ name: target.value }, { kind: 'name' })}
        className="h-8 w-40 rounded-md bg-transparent px-2 font-medium hover:bg-sunken focus:bg-sunken focus:outline-none"
      />
      <span className="mx-1 h-5 w-px bg-line" />
      <IconButton icon={Undo2} label="Undo (Ctrl + Z)" disabled={!past.length} onClick={undo} />
      <IconButton icon={Redo2} label="Redo (Ctrl + Y)" disabled={!future.length} onClick={redo} />

      <div className="ml-auto flex items-center gap-1">
        <button onClick={() => copyText(zpl)} title="Copy the ZPL, with its variables" className="btn h-8 px-2.5">
          <Copy size={16} /> Copy ZPL
        </button>
        <Menu
          className="h-8 px-2.5"
          items={[
            { label: 'Copy a link', icon: Link, onClick: onLink },
            { label: 'Copy as an image', icon: Copy, onClick: copyImage },
            { label: 'Save as PNG', icon: ImageDown, onClick: saveImage },
          ]}
        >
          <Share2 size={16} /> Share
        </Menu>
        <button onClick={onPrint} disabled={!canPrint} className="btn btn-primary h-8">
          <Printer size={16} /> Print
        </button>
      </div>
    </div>
  );
}
