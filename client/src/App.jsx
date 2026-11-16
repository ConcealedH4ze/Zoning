import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth.jsx'
import Shell, { BrandMark } from './components/Shell.jsx'
import { Spinner } from './components/ui.jsx'
import Login from './pages/Login.jsx'
import Register from './pages/Register.jsx'
import Dashboard from './pages/Dashboard.jsx'
import AdminHome from './pages/AdminHome.jsx'
import RecordList from './pages/RecordList.jsx'
import RecordDetail from './pages/RecordDetail.jsx'
import LCForm from './pages/LCForm.jsx'
import OPForm from './pages/OPForm.jsx'
import ZCForm from './pages/ZCForm.jsx'
import Settings from './pages/Settings.jsx'
import Users from './pages/Users.jsx'
import AuditLog from './pages/AuditLog.jsx'
import ChangePassword from './pages/ChangePassword.jsx'
import Verify from './pages/Verify.jsx'
import PrintLabel from './pages/PrintLabel.jsx'
import HelpCheatSheet from './pages/HelpCheatSheet.jsx'
import Reports from './pages/Reports.jsx'
import ReviewQueue from './pages/ReviewQueue.jsx'
import PrintSettings from './pages/PrintSettings.jsx'
import SearchResults from './pages/SearchResults.jsx'
import PropertyTimeline from './pages/PropertyTimeline.jsx'
import NotFound from './pages/NotFound.jsx'
import SessionWarning from './components/SessionWarning.jsx'

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-[var(--bg)]">
      <div className="flex flex-col items-center gap-4">
        <BrandMark size={38} />
        <Spinner size={17} className="text-[var(--ink-3)]" />
      </div>
    </div>
  )
}

function RequireAuth() {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <Splash />
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }
  if (user.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />
  }
  return <Outlet />
}

function RecordOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canViewRecords) return <Navigate to="/admin" replace />
  return children || <Outlet />
}

function AdminOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canManageUsers) return <Navigate to="/" replace />
  return children
}

function AuditOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canViewAdminAudit) return <Navigate to="/" replace />
  return children
}

function ZaOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canTunePrintLayout) return <Navigate to="/" replace />
  return children
}

function SettingsOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canAccessSettings) return <Navigate to="/" replace />
  return children
}

function Home() {
  const { user } = useAuth()
  return user?.permissions?.canViewRecords ? <Dashboard /> : <AdminHome />
}

export default function App() {
  return (
    <>
      <SessionWarning />
      <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify/:module/:id" element={<Verify />} />
      <Route path="/v/:token" element={<Verify />} />

      <Route element={<RequireAuth />}>
        <Route path="/change-password" element={<ChangePassword />} />
        <Route path="/print/:module/:id" element={<RecordOnly><PrintLabel /></RecordOnly>} />

        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="admin" element={<AdminOnly><AdminHome /></AdminOnly>} />
          <Route path="audit" element={<AuditOnly><AuditLog /></AuditOnly>} />
          <Route path="help" element={<HelpCheatSheet />} />
          <Route path="search" element={<RecordOnly><SearchResults /></RecordOnly>} />
          <Route path="reports" element={<RecordOnly><Reports /></RecordOnly>} />
          <Route path="review" element={<RecordOnly><ReviewQueue /></RecordOnly>} />
          <Route path="printing" element={<ZaOnly><PrintSettings /></ZaOnly>} />
          <Route path="timeline" element={<RecordOnly><PropertyTimeline /></RecordOnly>} />

          <Route element={<RecordOnly />}>
            <Route path="lc" element={<RecordList moduleKey="lc" />} />
            <Route path="lc/new" element={<LCForm />} />
            <Route path="lc/:id" element={<RecordDetail moduleKey="lc" />} />
            <Route path="lc/:id/edit" element={<LCForm />} />

            <Route path="op" element={<RecordList moduleKey="op" />} />
            <Route path="op/new" element={<OPForm />} />
            <Route path="op/:id" element={<RecordDetail moduleKey="op" />} />
            <Route path="op/:id/edit" element={<OPForm />} />

            <Route path="zc" element={<RecordList moduleKey="zc" />} />
            <Route path="zc/new" element={<ZCForm />} />
            <Route path="zc/:id" element={<RecordDetail moduleKey="zc" />} />
            <Route path="zc/:id/edit" element={<ZCForm />} />
          </Route>

          <Route path="settings" element={<SettingsOnly><Settings /></SettingsOnly>} />
          <Route path="users" element={<AdminOnly><Users /></AdminOnly>} />
        </Route>
      </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  )
}
