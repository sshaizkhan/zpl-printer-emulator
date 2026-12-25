import '@core/designer/canvas.css';
import { canvasLayout, dragElement, drawElement, GRID_MM, RESIZE_HANDLES } from '@core/designer/canvas.mjs';

const MAX_SIZE = { maxWidth: 500, maxHeight: 600 }; // pixels

export default function Canvas({ settings, elements, selectedId, showGrid, onSelect, onChange }) {
  const { label, scale, style } = canvasLayout(settings, MAX_SIZE);

  // handle: the resize handle that is dragged, or null to move the element
  const startDrag = (event, element, handle = null) => {
    event.preventDefault();
    event.stopPropagation();
    onSelect(element.id);

    const move = ({ clientX, clientY }) => {
      const dx = (clientX - event.clientX) / scale;
      const dy = (clientY - event.clientY) / scale;
      onChange(dragElement(element, handle, { dx, dy, label, snapToGrid: showGrid }));
    };
    const stop = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', stop);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', stop);
  };

  return (
    <div className="flex flex-1 items-start justify-center overflow-auto bg-gray-100 p-6 dark:bg-gray-950">
      <div
        className={`designer-canvas ${showGrid ? 'has-grid' : ''}`}
        style={{ ...style, '--grid': `${GRID_MM * scale}px` }}
        onMouseDown={() => onSelect(null)}
      >
        {elements.map((element) => {
          const drawing = drawElement(element, scale);
          const selected = element.id === selectedId;
          return (
            <div
              key={element.id}
              className={`${drawing.className} ${selected ? 'selected' : ''}`}
              style={drawing.style}
              onMouseDown={(event) => startDrag(event, element)}
            >
              {drawing.text}
              {selected &&
                element.type === 'box' &&
                RESIZE_HANDLES.map((handle) => (
                  <div
                    key={handle}
                    className={`resize-handle resize-${handle}`}
                    onMouseDown={(event) => startDrag(event, element, handle)}
                  />
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
