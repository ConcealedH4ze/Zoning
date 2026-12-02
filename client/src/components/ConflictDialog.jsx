import { RefreshCw, Save } from 'lucide-react'
import { formatDateTime, humanFieldLabel } from '../lib/format.js'
import { Modal } from './Modal.jsx'
import { Alert, Button } from './ui.jsx'

export default function ConflictDialog({ conflict, fieldLabels = {}, onClose, onReload, onKeepMine }) {
  const fields = (conflict?.conflicts || []).map((item) => fieldLabels[item.field] || humanFieldLabel(item.field))
  const person = conflict?.changedBy || 'another user'
  return (
    <Modal
      open={Boolean(conflict)}
      onClose={onClose}
      title="Someone else saved this record first"
      description={`Your last change was not saved because ${person} changed the same part of the record.`}
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep editing
          </Button>
          {onKeepMine ? (
            <Button variant="secondary" onClick={onKeepMine}>
              <Save size={14} /> Use my version
            </Button>
          ) : null}
          <Button variant="primary" onClick={onReload}>
            <RefreshCw size={14} /> Use {person}’s version
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Alert tone="warn">
          {person} saved a newer version
          {conflict?.updatedAt ? ` on ${formatDateTime(conflict.updatedAt)}` : ''}. Your typing is still in the form,
          but it has not been saved.
        </Alert>
        {fields.length ? (
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
              The part that was changed by someone else
            </p>
            <ul className="mt-1.5 space-y-1 text-[13.5px] text-[var(--ink-2)]">
              {fields.map((field) => (
                <li key={field} className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--warn)]" />
                  {field}
                </li>
              ))}
            </ul>
            <div className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-[var(--ink-3)]">
              <p>
                <strong className="text-[var(--ink-2)]">Use {person}’s version</strong> loads what they saved and
                discards your unsaved typing.
              </p>
              <p>
                <strong className="text-[var(--ink-2)]">Use my version</strong> keeps your typing, loads their other
                changes, and lets you save yours deliberately.
              </p>
            </div>
          </div>
        ) : null}
        <p className="text-[12.5px] text-[var(--ink-3)]">Nobody’s work is lost until you choose.</p>
      </div>
    </Modal>
  )
}
