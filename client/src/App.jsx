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
import MonitoringForm from './pages/MonitoringForm.jsx'
import Settings from './pages/Settings.jsx'
import Users from './pages/Users.jsx'
import AuditLog from './pages/AuditLog.jsx'
import ChangePassword from './pages/ChangePassword.jsx'
import Verify from './pages/Verify.jsx'
import PrintLabel from './pages/PrintLabel.jsx'
import HelpCheatSheet from './pages/HelpCheatSheet.jsx'
import Reports from './pages/Reports.jsx'
import ReviewQueue from './pages/ReviewQueue.jsx'
import ZaInbox from './pages/ZaInbox.jsx'
import Signatories from './pages/Signatories.jsx'
import SearchResults from './pages/SearchResults.jsx'
import PropertyTimeline from './pages/PropertyTimeline.jsx'
import Registry from './pages/Registry.jsx'
import RegistryDetail from './pages/RegistryDetail.jsx'
import MonitoringDashboard from './pages/MonitoringDashboard.jsx'
import MonitoringInspections from './pages/MonitoringInspections.jsx'
import MonitoringReports from './pages/MonitoringReports.jsx'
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
    // Never remember the change-password screen as the place to return to:
    // on a shared computer the next person to sign in would land there even
    // though their own password is fine.
    const from = location.pathname === '/change-password' ? '' : `${location.pathname}${location.search}`
    return <Navigate to="/login" replace state={from ? { from } : undefined} />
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

/** The full LC/OP/ZC workspace: Monitoring is sent to its own registry. */
function RecordWorkspaceOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canViewRegistries) return <Navigate to="/registry" replace />
  return children || <Outlet />
}

function RegistryOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canViewMonitoringRegistry) return <Navigate to="/" replace />
  return children || <Outlet />
}

/** Inspections are entered by the Encoder and the Zoning Administrator. */
function MonitoringEditorOnly({ children }) {
  const { user } = useAuth()
  if (user?.permissions?.canWriteMonitoring) return children
  return <Navigate to="/monitoring" replace />
}

function ReportsBranch() {
  const { user } = useAuth()
  return user?.permissions?.canViewRegistries ? <Reports /> : <MonitoringReports />
}

function MonitoringBranch() {
  const { user } = useAuth()
  return user?.permissions?.canViewRegistries ? <RecordList moduleKey="monitoring" /> : <MonitoringInspections />
}

function EditorOnly({ children }) {
  const { user } = useAuth()
  const location = useLocation()
  if (user?.permissions?.canEditRecords) return children || <Outlet />
  // A reader (Monitoring) lands on the record it tried to edit, not on a form
  // whose autosave the server would refuse.
  const editing = location.pathname.match(/^\/(lc|op|zc)\/(\d+)\/edit$/)
  return <Navigate to={editing ? `/${editing[1]}/${editing[2]}` : '/'} replace />
}

function MonitoringOnly({ children }) {
  const { user } = useAuth()
  if (!user?.permissions?.canViewRecords) return <Navigate to="/admin" replace />
  if (!user?.permissions?.canViewMonitoring) return <Navigate to="/" replace />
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
  if (user?.permissions?.canViewRegistries) return <Dashboard />
  if (user?.permissions?.canViewMonitoringRegistry) return <MonitoringDashboard />
  return <AdminHome />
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
        <Route path="/print/:module/:id" element={<RecordWorkspaceOnly><PrintLabel /></RecordWorkspaceOnly>} />

        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="admin" element={<AdminOnly><AdminHome /></AdminOnly>} />
          <Route path="audit" element={<AuditOnly><AuditLog /></AuditOnly>} />
          <Route path="help" element={<HelpCheatSheet />} />
          <Route path="search" element={<RecordWorkspaceOnly><SearchResults /></RecordWorkspaceOnly>} />
          <Route path="reports" element={<RecordOnly><ReportsBranch /></RecordOnly>} />
          <Route path="review" element={<RecordOnly><ReviewQueue /></RecordOnly>} />
          <Route path="za" element={<ZaOnly><ZaInbox /></ZaOnly>} />
          <Route path="signatories" element={<ZaOnly><Signatories /></ZaOnly>} />
          <Route path="timeline" element={<RecordWorkspaceOnly><PropertyTimeline /></RecordWorkspaceOnly>} />

          <Route path="registry" element={<RegistryOnly><Registry /></RegistryOnly>} />
          <Route path="registry/:module/:id" element={<RegistryOnly><RegistryDetail /></RegistryOnly>} />

          <Route element={<RecordWorkspaceOnly />}>
            <Route path="lc" element={<RecordList moduleKey="lc" />} />
            <Route path="lc/new" element={<EditorOnly><LCForm /></EditorOnly>} />
            <Route path="lc/:id" element={<RecordDetail moduleKey="lc" />} />
            <Route path="lc/:id/edit" element={<EditorOnly><LCForm /></EditorOnly>} />

            <Route path="op" element={<RecordList moduleKey="op" />} />
            <Route path="op/new" element={<EditorOnly><OPForm /></EditorOnly>} />
            <Route path="op/:id" element={<RecordDetail moduleKey="op" />} />
            <Route path="op/:id/edit" element={<EditorOnly><OPForm /></EditorOnly>} />

            <Route path="zc" element={<RecordList moduleKey="zc" />} />
            <Route path="zc/new" element={<EditorOnly><ZCForm /></EditorOnly>} />
            <Route path="zc/:id" element={<RecordDetail moduleKey="zc" />} />
            <Route path="zc/:id/edit" element={<EditorOnly><ZCForm /></EditorOnly>} />
          </Route>

          <Route element={<MonitoringOnly />}>
            <Route path="monitoring" element={<MonitoringBranch />} />
            <Route path="monitoring/new" element={<MonitoringEditorOnly><MonitoringForm /></MonitoringEditorOnly>} />
            <Route path="monitoring/:id" element={<RecordDetail moduleKey="monitoring" />} />
            <Route path="monitoring/:id/edit" element={<MonitoringEditorOnly><MonitoringForm /></MonitoringEditorOnly>} />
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
