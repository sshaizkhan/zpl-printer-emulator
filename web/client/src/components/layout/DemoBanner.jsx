const INSTALL = 'https://github.com/sshaizkhan/zpl-printer-emulator#quick-start';

const LINK = 'whitespace-nowrap font-medium text-accent underline underline-offset-2';

export default function DemoBanner() {
  return (
    <p className="flex-none border-b border-line bg-accent/[0.12] px-4 py-1.5 text-xs">
      This demo runs in your browser: nothing is sent anywhere, and your own programs cannot print to it.{' '}
      <a href={INSTALL} className={LINK}>
        Install the emulator
      </a>
      {' · '}
      <a href="guides/" className={LINK}>
        Guides
      </a>
      {' · '}
      <a href="accuracy/" className={LINK}>
        Accuracy
      </a>
    </p>
  );
}
