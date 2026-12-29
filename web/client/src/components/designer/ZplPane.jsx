import { useRef, useState } from 'react';
import { AlignLeft } from 'lucide-react';
import { beautify } from '@core/designer/format.mjs';
import { useDesign } from '../../design';
import Problems from '../panels/Problems';
import CommandHelp, { useCommands } from './CommandHelp';
import ZplEditor from './ZplEditor';

/**
 * The ZPL of the design, with help for the command at the caret and the problems. usual is the same with the usual
 * prefixes. onCaret gets the offset of the caret.
 */
export default function ZplPane({ zpl, usual, ranges, problems, onCaret, onProblem }) {
  const { delimiters, setZpl, undo, redo } = useDesign();
  const editor = useRef(null);
  const [caret, setCaret] = useState(0);
  const commands = useCommands();

  return (
    <div className="designer-zpl">
      <ZplEditor
        ref={editor}
        zpl={zpl}
        ranges={ranges}
        problems={problems}
        delimiters={delimiters}
        commands={commands}
        onChange={(text) => setZpl(text, { kind: 'typing' })}
        onCaret={(offset, text) => {
          setCaret(offset);
          onCaret(offset, text);
        }}
        onUndo={undo}
        onRedo={redo}
      />
      <div className="flex w-[38%] max-w-72 flex-none flex-col gap-3 overflow-y-auto border-l border-line p-3">
        <button
          type="button"
          onClick={() => setZpl(beautify(usual), { selection: [] })}
          disabled={!zpl.trim()}
          title="Put each field on a line of its own"
          className="btn btn-outline h-7 self-start px-2 text-xs"
        >
          <AlignLeft size={14} /> Beautify
        </button>
        {zpl !== usual && (
          <p className="text-xs leading-relaxed text-muted">
            This ZPL has other prefixes or another separator. A change on the canvas writes all of it with the usual
            ones, ^ ~ and the comma. It prints the same.
          </p>
        )}
        <CommandHelp zpl={zpl} caret={caret} commands={commands} />
        {problems?.length > 0 && (
          <Problems
            problems={problems}
            onSelect={(problem) => {
              onProblem(problem);
              editor.current.reveal(problem.start);
            }}
          />
        )}
      </div>
    </div>
  );
}
