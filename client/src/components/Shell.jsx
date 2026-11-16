import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Contrast,
  FileText,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Printer,
  ScrollText,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../lib/auth.jsx'
import { useTheme } from '../lib/theme.jsx'
import { TEXT_SIZES, useDisplay } from '../lib/display.jsx'
import { cx, initials } from '../lib/format.js'
import { ChangePasswordDialog } from './ChangePassword.jsx'

const SIDEBAR_KEY = 'laoag-sidebar'

function initialCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'collapsed'
  } catch {
    return false
  }
}

export function BrandMark({ size = 32 }) {
  return (
    <img
      src="/logo.jpg"
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-[8px] bg-white object-contain"
      aria-hidden="true"
    />
  )
}

export function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark />
      <div className="leading-tight">
        <p className="text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--ink)]">OCPDC Zoning</p>
        <p className="text-[11.5px] font-medium text-[var(--ink-3)]">City of Laoag</p>
      </div>
    </div>
  )
}

const recordWorkspace = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/lc', label: 'Locational Clearance', icon: FileText },
  { to: '/op', label: 'Occupancy Permit', icon: Building2 },
  { to: '/zc', label: 'Zoning Certificate', icon: ScrollText },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/printing', label: 'Printing', icon: Printer },
]

const adminWorkspace = [{ to: '/admin', label: 'Admin home', icon: LayoutDashboard, end: true }]

function SidebarContent({ onNavigate, onChangePassword, collapsed = false, onToggleCollapse }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const { dark, toggle } = useTheme()
  const { textSize, setTextSize, contrast, toggleContrast } = useDisplay()
  const textSizeIndex = Math.max(
    0,
    TEXT_SIZES.findIndex((item) => item.value === textSize),
  )
  const nextTextSize = TEXT_SIZES[(textSizeIndex + 1) % TEXT_SIZES.length]
  const workspace = user?.permissions?.canViewRecords
    ? recordWorkspace.filter((item) => item.to !== '/printing' || user?.permissions?.canTunePrintLayout)
    : adminWorkspace
  const itemProps = (label) => (collapsed ? { title: label, 'aria-label': label } : {})
  const hasAdminLinks = Boolean(
    user?.permissions?.canManageUsers || user?.permissions?.canViewAdminAudit || user?.permissions?.canAccessSettings,
  )
  const canReview = user?.permissions?.canReviewIssues

  return (
    <>
      {collapsed ? (
        <div className="flex flex-col items-center gap-1 px-2 pb-3 pt-4">
          <BrandMark size={30} />
          {onToggleCollapse ? (
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              title="Expand sidebar"
            >
              <ChevronRight size={16} />
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pb-5 pl-4 pr-2 pt-5">
          <Brand />
          {onToggleCollapse ? (
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
            >
              <ChevronLeft size={16} />
            </button>
          ) : null}
        </div>
      )}

      <nav className={cx('flex-1 overflow-y-auto px-2', collapsed && 'pt-1')} aria-label="Main">
        {collapsed ? null : (
          <form
            className="relative mb-3 px-1"
            onSubmit={(event) => {
              event.preventDefault()
              if (!query.trim()) return
              navigate(`/search?q=${encodeURIComponent(query.trim())}`)
              onNavigate?.()
            }}
          >
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]" />
            <input
              className="input h-9 pl-8 text-[13px]"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search records…"
              aria-label="Search records"
            />
          </form>
        )}
        {collapsed ? null : (
          <p className="px-2 pb-1.5 pt-2 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">
            Workspace
          </p>
        )}
        <div className="space-y-0.5">
          {workspace.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) => cx('nav-item', collapsed && 'justify-center', isActive && 'active')}
              {...itemProps(item.label)}
            >
              <item.icon size={17} strokeWidth={1.8} />
              {collapsed ? null : <span className="truncate">{item.label}</span>}
            </NavLink>
          ))}
        </div>

        <div className="mt-3 border-t border-[var(--border)] pt-3">
          {canReview ? (
            <NavLink
              to="/review"
              onClick={onNavigate}
              className={({ isActive }) => cx('nav-item', collapsed && 'justify-center', isActive && 'active')}
              {...itemProps('Review queue')}
            >
              <ClipboardCheck size={17} strokeWidth={1.8} />
              {collapsed ? null : <span>Review queue</span>}
            </NavLink>
          ) : null}
          <NavLink
            to="/help"
            onClick={onNavigate}
            className={({ isActive }) => cx('nav-item', collapsed && 'justify-center', isActive && 'active')}
            {...itemProps('Help & cheat sheet')}
          >
            <HelpCircle size={17} strokeWidth={1.8} />
            {collapsed ? null : <span>Help &amp; cheat sheet</span>}
          </NavLink>
        </div>

        {hasAdminLinks ? (
          <div className="mt-3 space-y-0.5 border-t border-[var(--border)] pt-3">
            {user?.permissions?.canManageUsers ? (
              <NavLink
                to="/users"
                onClick={onNavigate}
                className={({ isActive }) => cx('nav-item', collapsed && 'justify-center', isActive && 'active')}
                {...itemProps('Users')}
              >
                <Users size={17} strokeWidth={1.8} />
                {collapsed ? null : <span>Users</span>}
              </NavLink>
            ) : null}
            {user?.permissions?.canViewAdminAudit ? (
              <NavLink
                to="/audit"
                onClick={onNavigate}
                className={({ isActive }) => cx('nav-item', collapsed && 'justify-center', isActive && 'active')}
                {...itemProps('Audit log')}
              >
                <ShieldCheck size={17} strokeWidth={1.8} />
                {collapsed ? null : <span>Audit log</span>}
              </NavLink>
            ) : null}
            {user?.permissions?.canAccessSettings ? (
              <NavLink
                to="/settings"
                onClick={onNavigate}
                className={({ isActive }) => cx('nav-item', collapsed && 'justify-center', isActive && 'active')}
                {...itemProps('Settings')}
              >
                <SettingsIcon size={17} strokeWidth={1.8} />
                {collapsed ? null : <span>Settings</span>}
              </NavLink>
            ) : null}
          </div>
        ) : null}
      </nav>

      <div className="border-t border-[var(--border)] p-2">
        {collapsed ? (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => setTextSize(nextTextSize.value)}
              className="icon-btn text-[12px] font-bold"
              aria-label={`Text size: ${TEXT_SIZES[textSizeIndex].title}. Change to ${nextTextSize.title}.`}
              title={`Text size: ${TEXT_SIZES[textSizeIndex].title}`}
            >
              {TEXT_SIZES[textSizeIndex].label}
            </button>
            <button
              type="button"
              onClick={toggleContrast}
              className="icon-btn"
              aria-pressed={contrast}
              aria-label="High contrast"
              title={contrast ? 'Turn off high contrast' : 'Turn on high contrast'}
            >
              <Contrast size={15} />
            </button>
            <button
              type="button"
              onClick={toggle}
              className="icon-btn"
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={dark ? 'Light mode' : 'Dark mode'}
            >
              {dark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onChangePassword}
              aria-label="Change password"
              title="Change password"
            >
              <KeyRound size={15} />
            </button>
            <span
              className="grid h-8 w-8 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[12px] font-semibold text-[var(--ink-2)]"
              title={`${user?.name || ''} — ${user?.roleLabel || ''}`}
            >
              {initials(user?.name || '')}
            </span>
            <button type="button" className="icon-btn" onClick={logout} aria-label="Sign out" title="Sign out">
              <LogOut size={15} />
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-1 pb-1 pl-1 pr-0.5">
              <span className="text-[11.5px] text-[var(--ink-3)]">Text size</span>
              <div
                className="flex items-center gap-0.5 rounded-md border border-[var(--border)] p-0.5"
                role="group"
                aria-label="Text size"
              >
                {TEXT_SIZES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="text-size-btn"
                    aria-pressed={textSize === item.value}
                    aria-label={item.title}
                    title={item.title}
                    onClick={() => setTextSize(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-1 pb-1 pl-1 pr-0.5">
              <span className="text-[11.5px] text-[var(--ink-3)]">Appearance</span>
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={toggleContrast}
                  className="icon-btn"
                  aria-pressed={contrast}
                  aria-label="High contrast"
                  title={contrast ? 'Turn off high contrast' : 'Turn on high contrast'}
                >
                  <Contrast size={15} />
                </button>
                <button
                  type="button"
                  onClick={toggle}
                  className="icon-btn"
                  aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={dark ? 'Light mode' : 'Dark mode'}
                >
                  {dark ? <Sun size={15} /> : <Moon size={15} />}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={onChangePassword}
                  aria-label="Change password"
                  title="Change password"
                >
                  <KeyRound size={15} />
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-lg px-1.5 py-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[12px] font-semibold text-[var(--ink-2)]">
                {initials(user?.name || '')}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13.5px] font-medium text-[var(--ink)]">{user?.name}</p>
                <p className="truncate text-[11.5px] text-[var(--ink-3)]">{user?.roleLabel}</p>
              </div>
              <button type="button" className="icon-btn shrink-0" onClick={logout} aria-label="Sign out" title="Sign out">
                <LogOut size={15} />
              </button>
            </div>
          </>
        )}
      </div>
    </>
  )
}

export default function Shell() {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(initialCollapsed)
  const location = useLocation()

  useEffect(() => {
    setDrawerOpen(false)
  }, [location.pathname])

  useEffect(() => {
    // Published on the document root so portalled fixed bars track the sidebar.
    document.documentElement.style.setProperty('--sidebar-w', collapsed ? '72px' : '232px')
  }, [collapsed])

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

  const toggleSidebar = () => {
    setCollapsed((current) => {
      const next = !current
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded')
      } catch {
        /* storage can be unavailable in locked-down browsers */
      }
      return next
    })
  }

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-[var(--border)] bg-[var(--bg-elevated)] md:flex',
          collapsed ? 'w-[72px]' : 'w-[232px]',
        )}
      >
        <SidebarContent
          collapsed={collapsed}
          onToggleCollapse={toggleSidebar}
          onChangePassword={() => setPasswordOpen(true)}
        />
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
            <SidebarContent
              onNavigate={() => setDrawerOpen(false)}
              onChangePassword={() => {
                setDrawerOpen(false)
                setPasswordOpen(true)
              }}
            />
          </div>
        </div>
      ) : null}

      <div className={collapsed ? 'md:pl-[72px]' : 'md:pl-[232px]'}>
        <main className="mx-auto w-full max-w-[1200px] px-4 pb-20 pt-6 md:px-8 md:pt-8">
          <Outlet />
        </main>
      </div>

      <ChangePasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </div>
  )
}
