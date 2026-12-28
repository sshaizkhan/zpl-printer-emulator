/* global acquireVsCodeApi */
(() => {
  const vscode = acquireVsCodeApi();
  const byId = (id) => document.getElementById(id);
  const SIZE = ['width', 'height', 'unit', 'density', 'sizeFromZpl'];
  const form = byId('size');
  const zoom = byId('zoom');
  let state = vscode.getState() ?? {};
  let timer;

  const remember = (change) => vscode.setState((state = { ...state, ...change }));

  function applyZoom() {
    const factor = parseFloat(zoom.value) / 100;
    byId('labels').classList.toggle('whole', zoom.value === 'fit');
    for (const image of document.querySelectorAll('img')) {
      image.style.width = factor ? `${image.naturalWidth * factor}px` : '';
      image.classList.toggle('sharp', factor >= 1);
    }
  }

  function readSize() {
    return {
      width: byId('width').valueAsNumber,
      height: byId('height').valueAsNumber,
      unit: byId('unit').value,
      density: Number(byId('density').value),
      sizeFromZpl: byId('sizeFromZpl').checked,
    };
  }

  function showSize(size) {
    for (const name of SIZE) {
      const input = byId(name);
      if (input === document.activeElement) continue; // it is being changed
      if (input.type === 'checkbox') input.checked = size[name];
      else input.value = String(size[name]);
    }
  }

  function createLabel({ image, copies, description }, i, { length }) {
    const figure = document.createElement('figure');
    const picture = document.createElement('img');
    const caption = document.createElement('figcaption');
    picture.alt = description ? `Label with ${description}` : 'Label';
    picture.onload = () => {
      const { naturalWidth, naturalHeight } = picture;
      const parts = [`${naturalWidth} × ${naturalHeight} dots`];
      if (length > 1) parts.unshift(`Label ${i + 1} of ${length}`);
      if (copies > 1) parts.push(`${copies} copies`);
      caption.textContent = parts.join(' · ');
      applyZoom();
    };
    picture.src = image;
    figure.append(picture, caption);
    return figure;
  }

  function show({ uri, size, labels, errors, isCut }) {
    remember({ uri });
    showSize(size);
    byId('errors').replaceChildren(
      ...errors.map((message) => Object.assign(document.createElement('li'), { textContent: message }))
    );
    const figures = labels.map(createLabel);
    const hint = document.createElement('p');
    if (isCut) hint.textContent = `Only the first ${labels.length} different labels are shown.`;
    else if (!labels.length && !errors.length) hint.textContent = 'This ZPL prints no label.';
    byId('labels').replaceChildren(...figures, ...(hint.textContent ? [hint] : []));
    byId('save').disabled = !labels.length;
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', ({ target }) => {
    if (target === zoom) {
      remember({ zoom: zoom.value });
      applyZoom();
      return;
    }
    clearTimeout(timer);
    if (form.checkValidity()) timer = setTimeout(() => vscode.postMessage({ type: 'size', size: readSize() }), 300);
  });
  byId('save').addEventListener('click', () => vscode.postMessage({ type: 'save' }));
  window.addEventListener('message', ({ data }) => show(data));

  zoom.value = state.zoom ?? 'fit';
  vscode.postMessage({ type: 'ready' });
})();
