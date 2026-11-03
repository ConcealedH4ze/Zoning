import { Link } from 'react-router-dom'
import { BrandMark } from '../components/Shell.jsx'

export default function NotFound() {
  return (
    <div className="grid min-h-screen place-items-center bg-[var(--bg)] px-4">
      <div className="text-center">
        <div className="mx-auto mb-5 flex w-fit items-center gap-2.5">
          <BrandMark size={30} />
          <span className="text-[13px] font-semibold">LGU Laoag</span>
        </div>
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-3)]">404</p>
        <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.02em]">Page not found</h1>
        <p className="mt-1.5 text-[12.5px] text-[var(--ink-3)]">That address does not exist in the app.</p>
        <Link to="/" className="btn btn-primary mt-5">
          Back to dashboard
        </Link>
      </div>
    </div>
  )
}
