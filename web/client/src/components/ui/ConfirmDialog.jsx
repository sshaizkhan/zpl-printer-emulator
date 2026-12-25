import { useStore } from '../../store';
import Modal from './Modal';

/** Shows the question of the store's confirm(). */
export default function ConfirmDialog() {
  const confirmation = useStore((state) => state.confirmation);
  if (!confirmation) return null;
  const { question, action, answer } = confirmation;

  return (
    <Modal
      title={action}
      size="sm"
      onClose={() => answer(false)}
      onSubmit={() => answer(true)}
      footer={
        <>
          <button type="button" onClick={() => answer(false)} className="btn">
            Cancel
          </button>
          <button className="btn btn-primary">{action}</button>
        </>
      }
    >
      <p className="text-muted">{question}</p>
    </Modal>
  );
}
