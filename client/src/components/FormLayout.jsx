import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { SectionCard } from './ui.jsx'

export default function FormLayout({ backTo, backLabel, eyebrow, title, subtitle, meta, children, footer, onSubmit }) {
  return (
    <form onSubmit={onSubmit} className="page-in pb-32" noValidate>
      <div className="mx-auto max-w-3xl">
        <Link
          to={backTo}
          className="mb-4 inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
        >
          <ArrowLeft size={13} /> {backLabel}
        </Link>
        {eyebrow ? (
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">{eyebrow}</p>
        ) : null}
        <h1 className="mt-1 text-[23px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] md:text-[25px]">
          {title}
        </h1>
        {subtitle ? <p className="mt-1.5 text-[12.5px] text-[var(--ink-2)]">{subtitle}</p> : null}
        {meta ? <div className="mt-4">{meta}</div> : null}
        <div className="mt-6 space-y-4">{children}</div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--bg-elevated)] md:left-[232px]">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-8">
          {footer}
        </div>
      </div>
    </form>
  )
}

export function FormSection({ title, description, children }) {
  return (
    <SectionCard title={title} description={description}>
      <div className="space-y-4">{children}</div>
    </SectionCard>
  )
}
