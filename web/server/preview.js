const { defaults, parseSettings, render } = require('../../core');
const { HttpError, refuseInvalid } = require('./http-error');

const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;

/** Render ZPL without printing it, for the label designer. Resolves to an image URL. */
async function renderPreview(zpl, { density, width, height, unit }, labelaryUrl) {
  const size = refuseInvalid(() => parseSettings({ density, width, height, unit }, defaults));
  const image = await render(zpl, { ...defaults, ...size }, { labelaryUrl }).catch((err) => {
    throw new HttpError(422, err.message);
  });
  return dataUrl(image);
}

module.exports = { dataUrl, renderPreview };
