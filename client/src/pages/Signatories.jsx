import { PageHeader } from '../components/ui.jsx'
import SignatoriesPanel from '../components/SignatoriesPanel.jsx'

export default function Signatories() {
  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Certificates"
        title="Signatories"
        description="Manage the officers who sign Locational Clearances and Zoning Certificates by effective date."
      />
      <SignatoriesPanel />
    </div>
  )
}
