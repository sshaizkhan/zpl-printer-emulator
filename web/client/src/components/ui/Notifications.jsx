import { useEffect } from 'react';
import { AlertTriangle, CheckCircle, Info, X, XCircle } from 'lucide-react';
import { useStore } from '../../store';

const VISIBLE_MS = 4000;

const STYLES = {
  success: {
    icon: CheckCircle,
    colors:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300',
  },
  error: {
    icon: XCircle,
    colors: 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300',
  },
  warning: {
    icon: AlertTriangle,
    colors:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300',
  },
  info: {
    icon: Info,
    colors: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-300',
  },
};

export default function Notifications() {
  const notifications = useStore((state) => state.notifications);
  return (
    <div role="status" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-96 flex-col gap-2">
      {notifications.map((notification) => (
        <Notification key={notification.id} {...notification} />
      ))}
    </div>
  );
}

function Notification({ id, text, type }) {
  const dismiss = useStore((state) => state.dismissNotification);
  const { icon: Icon, colors } = STYLES[type] ?? STYLES.info;

  useEffect(() => {
    const timer = setTimeout(() => dismiss(id), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [id, dismiss]);

  return (
    <div
      className={`pointer-events-auto flex animate-notification items-start gap-3 rounded-lg border p-3 shadow-lg backdrop-blur-sm ${colors}`}
    >
      <Icon size={18} className="mt-0.5 flex-none" />
      <p className="flex-1 text-sm">{text}</p>
      <button
        onClick={() => dismiss(id)}
        className="flex-none rounded p-0.5 opacity-60 hover:opacity-100"
        title="Dismiss"
      >
        <X size={14} />
      </button>
    </div>
  );
}
