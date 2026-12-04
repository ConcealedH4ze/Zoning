import { Link } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { PageHeader, SectionCard } from '../components/ui.jsx'
import { useAuth } from '../lib/auth.jsx'

const SHORTCUTS = [
  {
    title: '1. Sign in and find your work',
    items: [
      'Open the address your IT staff wrote down, then sign in with your username and password.',
      'The Dashboard shows the registry totals. “Continue where you left off” opens the records you touched last.',
      'To find a record, type the document number or the owner’s name in the big search box at the top of any registry.',
    ],
  },
  {
    title: '2. Start a new record',
    items: [
      'Choose Locational Clearance, Occupancy Permit or Zoning Certificate in the left menu, then press “New”.',
      'Type a document number or the owner’s name. The draft is created and saved by itself — there is no Save button.',
      'A field marked with * must be filled in before the record is finished.',
    ],
  },
  {
    title: '3. Finish a record',
    items: [
      'Work down the form. The yellow banner lists exactly what is still missing; click a missing item to jump to it.',
      'When every * field is filled in, the record finishes automatically and becomes “Sent to Zoning Administrator”.',
      'Press the green “Done” button at the bottom when you are finished. It confirms everything is saved and takes you back.',
    ],
  },
  {
    title: '4. What the words mean',
    items: [
      '“Not finished yet” — a draft. Anyone on the records team can add to it.',
      '“Sent to Zoning Administrator” — the encoder’s work is complete; the ZA reviews it next.',
      '“Complete” — all required record fields are filled. Every form has a separate ZA approval; LC decision and clearance approval are independent.',
      '“3 things still to fill in” — the number of * fields that are still empty.',
    ],
  },
  {
    title: '5. Numbers and the QR code',
    items: [
      'The “Last number used” hint shows the previous number. Press “Use” to start from the next number, then correct it if needed.',
      'Document numbers must be unique in each registry. A duplicate is flagged immediately.',
      'Every record gets its QR code automatically on the first save. A draft label is marked DRAFT — NOT VALID.',
    ],
  },
  {
    title: '6. If something looks wrong',
    items: [
      '“Required” in red means the record is already finished, so a needed field cannot be emptied. Type the value back.',
      '“Not saved” means the server could not be reached. Check the network cable, then keep typing; it retries.',
      'A new barangay is only added after you confirm it. If it looks like a typo, use the “Did you mean …?” suggestion.',
      'Forgotten password? Ask your Administrator to reset it. You will choose a new one at the next sign-in.',
    ],
  },
  {
    title: '7. Importing records from Excel',
    items: [
      'Open the registry (LC, OP, or ZC) and click “Import .xlsx”. Make sure you are in the intended module before choosing your file.',
      'Step 1: Choose your .xlsx file and sheet. The system checks headers automatically so you cannot accidentally import the wrong sheet.',
      'Step 2: Check columns. The system pairs columns automatically and confirms all required fields are mapped.',
      'Step 3: Review rows. Check Ready, Drafts (records missing fields), Duplicates (skipped automatically), and any Problems (you can download problem rows as an Excel file to correct offline). If new barangays appear, approve them or accept the suggested spelling.',
      'Step 4: Confirm and import. Records are imported safely in one batch. If an error is noticed later, you can undo the import from the Batch history tab.',
    ],
  },
  {
    title: '8. Monitoring inspections and follow-ups',
    items: [
      'Monitoring tracks compliance checks after issuance: business name, owner, location, lot no., decision (Compliant or Non-compliant), remarks and inspector.',
      'Daily/weekly rhythm: open Monitoring → For follow-up, work Overdue items first, re-inspect, then mark Resolved with the date resolved. Resolving a case updates Follow-up Status while keeping the original Decision on file.',
      'Follow-up statuses: No follow-up needed (compliant), For follow-up (needs re-inspection by the due date), Resolved (corrected), Closed (business closed or relocated).',
      'Optional link: to check a specific LC, ZC or OP, open that record and click “Monitor this record” — or expand “Linked record (optional)” in the Monitoring form — to prefill empty fields and copy LC conditions. Existing typed values are never overwritten without your choice.',
      'Monitoring inspections are completed directly by Monitoring staff (no ZA approval required) and can be updated as follow-ups are resolved. The Zoning Administrator reviews the monthly Monitoring report.',
    ],
  },
  {
    title: '9. The ARTA service clock',
    items: [
      'Every LC, OP and ZC has a “Service clock (ARTA)” section: choose Simple, Complex or Highly technical and enter the date the complete application was received.',
      'The due date is counted in working days — Monday to Friday — minus the holidays listed in Settings. The day of receipt is day 0.',
      'When the document is handed to the applicant, press “Record release”. A released due date is frozen: later holiday corrections cannot make an old release late.',
      'Overdue applications appear in the Zoning Administrator inbox and in Reports → ARTA service compliance. A draft counts, because ARTA measures the time from receipt.',
      'The Zoning Administrator may backdate a release, or undo one with a reason, from the record page. Both are written to the record’s activity list.',
    ],
  },
]

export default function HelpCheatSheet() {
  const { user } = useAuth()
  return (
    <>
      <div className="no-print">
        <PageHeader
          eyebrow="Help"
          title="Quick guide for the desk"
          description="A one-page reminder of the everyday steps. Print it and keep it beside the computer."
          actions={
            <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
              <Printer size={15} /> Print this page
            </button>
          }
        />
        <Link
          to={user?.permissions?.canViewRecords ? '/' : '/admin'}
          className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
        >
          <ArrowLeft size={13} /> Back to the app
        </Link>
      </div>

      <div className="paper mx-auto max-w-3xl px-6 py-7 md:px-9 md:py-9">
        <header className="avoid-break border-b-2 border-solid border-[#2a2820] pb-3">
          <p className="text-[12px] font-semibold uppercase tracking-[0.16em] paper-muted">OCPDC Zoning · City of Laoag</p>
          <h1 className="mt-1 text-[25px] font-bold leading-tight">Quick guide for the desk</h1>
          <p className="mt-1 text-[13.5px] paper-muted">
            Locational Clearance · Occupancy Permit · Zoning Certificate · Monitoring
          </p>
        </header>

        {SHORTCUTS.map((section) => (
          <section key={section.title} className="avoid-break mt-5">
            <h2 className="text-[16px] font-bold">{section.title}</h2>
            <ul className="mt-1.5 space-y-1.5 pl-5 text-[14px] leading-relaxed" style={{ listStyleType: 'disc' }}>
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}

        <footer className="avoid-break mt-6 flex flex-wrap items-end justify-between gap-4 border-t border-solid border-[#2a2820] pt-3 text-[12.5px]">
          <p className="paper-muted">
            Larger text: use <strong>A / A+ / A++</strong> at the bottom of the left menu. Print again for a larger copy.
          </p>
          <p className="paper-muted">Questions: ask your Administrator or Zoning Administrator.</p>
        </footer>
      </div>

      <div className="no-print mt-4">
        <SectionCard title="More detail" description="The full operator guide is in the README, held by the office administrator.">
          <p className="text-[13.5px] leading-relaxed text-[var(--ink-2)]">
            For backups, account approval, imports and the full list of role permissions, ask your IT staff for the
            system README. Changes you make to records are saved automatically and recorded in each record’s activity
            list.
          </p>
        </SectionCard>
      </div>
    </>
  )
}
