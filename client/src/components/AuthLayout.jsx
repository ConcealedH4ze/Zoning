import { BrandMark } from './Shell.jsx'

export default function AuthLayout({ title, description, children, footer }) {
  return (
    <div className="dotted-bg relative flex min-h-screen flex-col bg-[var(--bg)]">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-[var(--bg)] via-[var(--bg)] to-transparent" />
      <div className="relative flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-[404px]">
          <div className="mb-6 flex items-center gap-3">
            <BrandMark size={36} />
            <div className="leading-tight">
              <p className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink)]">LGU Laoag</p>
              <p className="text-[11px] font-medium text-[var(--ink-3)]">Zoning Encoding System</p>
            </div>
          </div>
          <div className="card p-6 shadow-[var(--shadow-sm)] md:p-7">
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]">{title}</h1>
            {description ? <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-2)]">{description}</p> : null}
            {children}
          </div>
          {footer}
          <p className="mt-6 text-center text-[10.5px] leading-relaxed text-[var(--ink-3)]">
            Laoag City, Ilocos Norte
            <br />
            For use on the LGU Laoag local network
          </p>
        </div>
      </div>
    </div>
  )
}
