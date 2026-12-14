import SidebarClient, { type AdminNavKey } from "./SidebarClient";

const EMPTY_COUNTS = {
  jobsActionNeeded: 0,
  onboardingsPending: 0,
  applicantsNew: 0,
  payoutsDuePros: 0,
};

export default function AdminLoadingShell({
  active,
  title,
}: {
  active: AdminNavKey;
  title: string;
}) {
  return (
    <SidebarClient
      who="Ops Center"
      active={active}
      counts={EMPTY_COUNTS}
      breadcrumbs={[{ label: title }]}
    >
      <div className="ops-page-head">
        <div>
          <h1 className="admin-h1">{title}</h1>
          <div className="ops-skel" style={{ width: 280, height: 14, marginTop: 8 }} />
        </div>
      </div>

      <div className="ops-kpi-grid" style={{ marginBottom: 18 }}>
        <div className="ops-kpi-card">
          <div className="ops-skel" style={{ width: 90, height: 11, marginBottom: 10 }} />
          <div className="ops-skel" style={{ width: 120, height: 26, marginBottom: 8 }} />
          <div className="ops-skel" style={{ width: 140, height: 11 }} />
        </div>
        <div className="ops-kpi-card">
          <div className="ops-skel" style={{ width: 90, height: 11, marginBottom: 10 }} />
          <div className="ops-skel" style={{ width: 120, height: 26, marginBottom: 8 }} />
          <div className="ops-skel" style={{ width: 140, height: 11 }} />
        </div>
        <div className="ops-kpi-card">
          <div className="ops-skel" style={{ width: 90, height: 11, marginBottom: 10 }} />
          <div className="ops-skel" style={{ width: 120, height: 26, marginBottom: 8 }} />
          <div className="ops-skel" style={{ width: 140, height: 11 }} />
        </div>
        <div className="ops-kpi-card">
          <div className="ops-skel" style={{ width: 90, height: 11, marginBottom: 10 }} />
          <div className="ops-skel" style={{ width: 120, height: 26, marginBottom: 8 }} />
          <div className="ops-skel" style={{ width: 140, height: 11 }} />
        </div>
      </div>

      <div className="board" style={{ padding: 20, display: "grid", gap: 14 }}>
        <div className="ops-skel" style={{ width: "100%", height: 42 }} />
        <div className="ops-skel" style={{ width: "100%", height: 42 }} />
        <div className="ops-skel" style={{ width: "100%", height: 42 }} />
        <div className="ops-skel" style={{ width: "100%", height: 42 }} />
      </div>
    </SidebarClient>
  );
}
