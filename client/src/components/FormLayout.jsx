import { Children, cloneElement, isValidElement } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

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
          <fieldset disabled={disabled} className="m-0 min-w-0 space-y-6 border-0 p-0">
            {(() => {
              let step = 0
              return Children.map(children, (child) => {
                if (!isValidElement(child)) return child
                if (child.type === FormSection) {
                  step += 1
                  return cloneElement(child, { step })
                }
                return child
              })
            })()}
          </fieldset>
        </div>
        {footer ? (
          <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </form>
  )
}

export function FormSection({ title, description, step, children }) {
  return (
    <section className="card overflow-hidden">
      {title ? (
        <header className="flex items-start gap-3 border-b border-[var(--border)] bg-[var(--surface-2)]/65 px-5 py-3.5">
          {step ? (
            <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[12px] font-semibold tabular-nums text-[var(--accent)]">
              {step}
            </span>
          ) : null}
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{title}</h2>
            {description ? <p className="mt-0.5 text-[13px] leading-snug text-[var(--ink-2)]">{description}</p> : null}
          </div>
        </header>
      ) : null}
      <div className="space-y-4 p-5 md:p-6">{children}</div>
    </section>
  )
}
