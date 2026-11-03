import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  Building2,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ScrollText,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../lib/auth.jsx'
import { useTheme } from '../lib/theme.jsx'
import { cx, initials } from '../lib/format.js'

export function BrandMark({ size = 32 }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-[8px] bg-[var(--accent)] text-[var(--on-accent)]"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24" fill="none">
        <path d="M3.5 20.5V9.6L12 4.5l8.5 5.1v10.9h-5.2v-6.6H8.7v6.6H3.5z" fill="currentColor" />
      </svg>
    </span>
  )
}

export function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark />
      <div className="leading-tight">
        <p className="text-[13.5px] font-semibold tracking-[-0.015em] text-[var(--ink)]">LGU Laoag</p>
        <p className="text-[10.5px] font-medium text-[var(--ink-3)]">Zoning Encoding System</p>
      </div>
    </div>
  )
}

const recordWorkspace = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/lc', label: 'Locational Clearance', icon: FileText },
  { to: '/op', label: 'Occupancy Permit', icon: Building2 },
  { to: '/zc', label: 'Zoning Certificate', icon: ScrollText },
]

const adminWorkspace = [{ to: '/admin', label: 'Admin home', icon: LayoutDashboard, end: true }]

function SidebarContent({ onNavigate }) {
  const { user, logout } = useAuth()
  const { dark, toggle } = useTheme()
  const workspace = user?.permissions?.canViewRecords ? recordWorkspace : adminWorkspace
  return (
    <>
      <div className="px-4 pb-5 pt-5">
        <Brand />
      </div>
      <nav className="flex-1 overflow-y-auto px-2" aria-label="Main">
        <p className="px-2 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">
          Workspace
        </p>
        <div className="space-y-0.5">
          {workspace.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) => cx('nav-item', isActive && 'active')}
            >
              <item.icon size={16} strokeWidth={1.8} />
              <span className="truncate">{item.label}</span>
            </NavLink>
          ))}
        </div>

        <p className="px-2 pb-1.5 pt-5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">
          Administration
        </p>
        <div className="space-y-0.5">
          {user?.permissions?.canManageUsers ? (
            <NavLink
              to="/users"
              onClick={onNavigate}
              className={({ isActive }) => cx('nav-item', isActive && 'active')}
            >
              <Users size={16} strokeWidth={1.8} />
              <span>Users</span>
            </NavLink>
          ) : null}
          {user?.permissions?.canViewAdminAudit ? (
            <NavLink
              to="/audit"
              onClick={onNavigate}
              className={({ isActive }) => cx('nav-item', isActive && 'active')}
            >
              <ShieldCheck size={16} strokeWidth={1.8} />
              <span>Audit log</span>
            </NavLink>
          ) : null}
          {user?.permissions?.canManageClassifications ? (
            <NavLink to="/settings" onClick={onNavigate} className={({ isActive }) => cx('nav-item', isActive && 'active')}>
              <SettingsIcon size={16} strokeWidth={1.8} />
              <span>Settings</span>
            </NavLink>
          ) : null}
          <NavLink
            to="/change-password"
            onClick={onNavigate}
            className={({ isActive }) => cx('nav-item', isActive && 'active')}
          >
            <KeyRound size={16} strokeWidth={1.8} />
            <span>Change password</span>
          </NavLink>
        </div>
      </nav>

      <div className="border-t border-[var(--border)] p-2">
        <div className="flex items-center justify-between px-1 pb-1">
          <span className="text-[10.5px] text-[var(--ink-3)]">Appearance</span>
          <button
            type="button"
            onClick={toggle}
            className="icon-btn"
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={dark ? 'Light mode' : 'Dark mode'}
          >
            {dark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
        <div className="flex items-center gap-2 rounded-lg px-1.5 py-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[11px] font-semibold text-[var(--ink-2)]">
            {initials(user?.name || '')}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[12.5px] font-medium text-[var(--ink)]">{user?.name}</p>
            <p className="truncate text-[10.5px] text-[var(--ink-3)]">{user?.roleLabel}</p>
          </div>
          <button type="button" className="icon-btn shrink-0" onClick={logout} aria-label="Sign out" title="Sign out">
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </>
  )
}

export default function Shell() {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const location = useLocation()

  useEffect(() => {
    setDrawerOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!drawerOpen) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') setDrawerOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [drawerOpen])

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[232px] flex-col border-r border-[var(--border)] bg-[var(--bg-elevated)] md:flex">
        <SidebarContent />
      </aside>

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 md:hidden">
        <button type="button" className="icon-btn -ml-2" onClick={() => setDrawerOpen(true)} aria-label="Open menu">
          <Menu size={18} />
        </button>
        <Brand />
      </header>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/35" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <div className="absolute inset-y-0 left-0 flex w-[270px] flex-col border-r border-[var(--border)] bg-[var(--bg-elevated)] shadow-xl">
            <button
              type="button"
              className="icon-btn absolute right-2 top-3"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close menu"
            >
              <X size={17} />
            </button>
            <SidebarContent onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="md:pl-[232px]">
        <main className="mx-auto w-full max-w-[1200px] px-4 pb-20 pt-6 md:px-8 md:pt-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
