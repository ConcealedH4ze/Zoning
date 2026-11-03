import { RefreshCw, Save } from 'lucide-react'
import { formatDateTime } from '../lib/format.js'
import { Modal } from './Modal.jsx'
import { Alert, Button } from './ui.jsx'

export default function ConflictDialog({ conflict, fieldLabels = {}, onClose, onReload, onKeepMine }) {
  const fields = (conflict?.conflicts || []).map((item) => fieldLabels[item.field] || item.field)
  return (
    <Modal
      open={Boolean(conflict)}
      onClose={onClose}
      title="This record was changed"
      description={conflict ? `This record was changed by ${conflict.changedBy || 'another user'}.` : ''}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep editing
          </Button>
          {onKeepMine ? (
            <Button variant="secondary" onClick={onKeepMine}>
              <Save size={14} /> Keep mine
            </Button>
          ) : null}
          <Button variant="primary" onClick={onReload}>
            <RefreshCw size={14} /> Keep theirs
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Alert tone="warn">
          {conflict?.changedBy || 'Another user'} saved a newer version
          {conflict?.updatedAt ? ` on ${formatDateTime(conflict.updatedAt)}` : ''}. Your latest change was not saved.
        </Alert>
        {fields.length ? (
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
              Fields changed by someone else
            </p>
            <ul className="mt-1.5 space-y-1 text-[13.5px] text-[var(--ink-2)]">
              {fields.map((field) => (
                <li key={field} className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--warn)]" />
                  {field}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-3)]">
              <strong>Keep theirs</strong> reloads the saved record and discards your unsaved values. <strong>Keep mine</strong>{' '}
              loads their version and keeps your values in the form so you can save them deliberately.
            </p>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
