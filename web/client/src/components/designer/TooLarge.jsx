import { isChanged, tabsOf, useDesign } from '../../design';

function describe(tab, what) {
  const name = `“${tab.name || 'Untitled label'}”`;
  if (what === 'table')
    return `The table of ${name} is too large for this browser to keep. Open it again after a reload.`;
  return isChanged(tab)
    ? `${name} is too large for this browser to keep. Save it, or its changes are lost when you close or reload this page.`
    : `${name} is too large for this browser to keep. Open its file again after a reload.`;
}

/** Tells which designs are lost with the page, because the storage of the browser is full. */
export default function TooLarge() {
  const design = useDesign();
  return tabsOf(design)
    .filter(({ key }) => design.tooLarge[key])
    .map((tab) => (
      <p key={tab.id} role="alert" className="flex-none border-b border-line bg-warn/10 px-4 py-1.5 text-xs">
        {describe(tab, design.tooLarge[tab.key])}
      </p>
    ));
}
