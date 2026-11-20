import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { SectionCard } from './ui.jsx'

export default function FormLayout({
  backTo,
  backLabel,
  eyebrow,
  title,
  subtitle,
  meta,
  children,
  footer,
  onSubmit,
  embedded = false,
  disabled = false,
}) {
  return (
    <form onSubmit={onSubmit} className={embedded ? undefined : 'page-in'} noValidate>
      <div className="mx-auto max-w-3xl">
        {embedded ? null : (
          <Link
            to={backTo}
            className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
          >
            <ArrowLeft size={13} /> {backLabel}
          </Link>
        )}
        {embedded ? null : (
          <>
            {eyebrow ? (
              <p className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">{eyebrow}</p>
            ) : null}
            <h1 className="mt-1 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] md:text-[26px]">
              {title}
            </h1>
            {subtitle ? <p className="mt-1.5 text-[13.5px] text-[var(--ink-2)]">{subtitle}</p> : null}
          </>
        )}
        {meta ? <div className={embedded ? 'mb-4' : 'mt-4'}>{meta}</div> : null}
        <div className="mt-6">
          <fieldset disabled={disabled} className="m-0 min-w-0 space-y-4 border-0 p-0">
            {children}
          </fieldset>
        </div>
        {footer ? (
          <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            {footer}
          </div>
        ) : null}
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
