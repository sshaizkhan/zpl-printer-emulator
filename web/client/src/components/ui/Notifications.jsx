import { useEffect, useLayoutEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle, Info, X, XCircle } from 'lucide-react';
import { useStore } from '../../store';

const VISIBLE_MS = 4000;

const STYLES = {
  success: { icon: CheckCircle, color: 'text-ok' },
  error: { icon: XCircle, color: 'text-bad' },
  warning: { icon: AlertTriangle, color: 'text-warn' },
  info: { icon: Info, color: 'text-muted' },
};

export default function Notifications() {
  const notifications = useStore((state) => state.notifications);
  const ref = useRef(null);

  // As a popover that is shown again, it is above any dialog that was opened in the meantime
  useLayoutEffect(() => {
    ref.current.hidePopover();
    ref.current.showPopover();
  }, [notifications]);

  return (
    <div
      ref={ref}
      popover="manual"
      role="status"
      className="pointer-events-none inset-x-4 bottom-16 top-auto m-0 flex w-auto flex-col items-center gap-2 overflow-visible bg-transparent p-0 text-ink lg:left-60"
    >
      {notifications.map((notification) => (
        <Notification key={notification.id} {...notification} />
      ))}
    </div>
  );
}

function Notification({ id, text, type }) {
  const dismiss = useStore((state) => state.dismissNotification);
  const { icon: Icon, color } = STYLES[type] ?? STYLES.info;

  useEffect(() => {
    const timer = setTimeout(() => dismiss(id), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [id, dismiss]);

  return (
    <div className="pointer-events-auto flex max-w-md animate-appear items-start gap-2.5 rounded-xl border border-line bg-surface py-2.5 pl-3.5 pr-2.5 shadow-xl">
      <Icon size={17} className={`mt-0.5 flex-none ${color}`} />
      <p className="min-w-0 break-words">{text}</p>
      <button onClick={() => dismiss(id)} className="flex-none rounded p-0.5 text-muted hover:text-ink" title="Dismiss">
        <X size={15} />
      </button>
    </div>
  );
}
