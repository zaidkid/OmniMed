"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, BrainCircuit, FileText, Home, Network, Search, Settings, ShieldCheck, UserRound } from "lucide-react";
import { API } from "../Ui"; // adjust path to match your project

const links = [
  { label: "Home", href: "/", icon: Home, group: "Workspace" },
  { label: "Patient Library", href: "/documents", icon: UserRound, group: "Workspace" },
  { label: "Clinical Reports", href: "/#upload-report-section", icon: FileText, group: "Workspace" },
  { label: "Evidence Search", href: "/evidence", icon: Search, group: "Workspace" },
  { label: "Reassessment", href: "/reassessment", icon: Activity, group: "Workspace" },
  { label: "Clinical Intelligence", href: "/#clinical-intelligence-card", icon: BrainCircuit, group: "Workspace" },
  { label: "Evidence Graph", href: "/knowledge-graph", icon: Network, group: "System" },
  { label: "System Health", href: "/#system-health-panel", icon: Activity, group: "System" },
  { label: "Settings", href: "/settings", icon: Settings, group: "System" },
];

const DOT = { true: undefined, false: { background: "#ef4444" }, null: { background: "#9ca3af" } };

export default function Sidebar() {
  const pathname = usePathname();
  const [up, setUp] = useState<boolean | null>(null);

  useEffect(() => {
    const check = () =>
      document.visibilityState === "visible" &&
      fetch(`${API}/health`, { cache: "no-store", signal: AbortSignal.timeout(5000) })
        .then((r) => setUp(r.ok))
        .catch(() => setUp(false));
    check();
    const id = setInterval(check, 15000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  return (
    <aside className="omni-sidebar">
      <Link href="/" className="omni-brand">
        <div className="omni-brand-icon"><BrainCircuit size={25} /></div>
        <div>
          <div className="omni-brand-name">OmniMed</div>
          <div className="omni-brand-subtitle">Clinical AI Copilot</div>
        </div>
      </Link>

      <nav className="omni-nav" aria-label="Main navigation">
        {["Workspace", "System"].map((group) => (
          <div className="omni-nav-group" key={group}>
            <p className="omni-nav-label">{group}</p>
            {links.filter((item) => item.group === group).map(({ label, href, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : !href.includes("#") && pathname.startsWith(href);
              return (
                <Link key={href} href={href} className={`omni-nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                  <Icon size={17} strokeWidth={1.9} />
                  <span>{label}</span>
                  {label === "System Health" && <span className="omni-live-dot omni-nav-live-dot" style={DOT[String(up) as keyof typeof DOT]} title={up === true ? "Backend online" : up === false ? "Backend offline" : "Checking backend"} />}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="omni-sidebar-bottom">
        <div className="omni-trust-card"><ShieldCheck size={18} /><span>Evidence-based<br />Clinician in control</span></div>
        <div className="omni-sidebar-divider" />
        <div className="omni-sidebar-profile"><span className="omni-sidebar-avatar">ZK</span><span><strong>Zaid Kidwai</strong><small>Clinician</small></span><UserRound size={15} /></div>
        <div className="omni-version">OMNIMED · DEVELOPMENT</div>
      </div>
    </aside>
  );
}
