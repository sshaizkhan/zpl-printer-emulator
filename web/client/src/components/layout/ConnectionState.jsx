import { useStore } from '../../store';

/** Tells when the server is gone. The status is always on the page, because screen readers only notice its changes. */
export default function ConnectionState() {
  const connected = useStore((state) => state.connected);
  return (
    <div role="status" className="flex-none">
      {!connected && (
        <p className="border-b border-line bg-warn/10 px-4 py-1.5 text-center font-medium">
          No connection to the server. Trying again...
        </p>
      )}
    </div>
  );
}
