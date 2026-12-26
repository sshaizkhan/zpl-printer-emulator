const { defaults, render } = require('../../core');
const { HttpError } = require('./http-error');

const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;

/** Render ZPL without printing it, for the label designer. Resolves to an image URL. */
async function renderPreview(zpl, settings, labelaryUrl) {
  const image = await render(zpl, { ...defaults, ...settings }, { labelaryUrl }).catch((err) => {
    throw new HttpError(422, err.message);
  });
  return dataUrl(image);
}

module.exports = { dataUrl, renderPreview };
