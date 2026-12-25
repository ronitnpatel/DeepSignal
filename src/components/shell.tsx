"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Activity, ArrowLeftRight, ArrowUpRight, BookOpen, CircleHelp, Compass, FlaskConical, LayoutDashboard, Menu, X } from "lucide-react";

const navigation = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/markets", label: "Markets", icon: Compass },
  { href: "/research", label: "AI Research", icon: FlaskConical },
  { href: "/cross-market", label: "Arbitrage Watch", icon: ArrowLeftRight },
];

export function SignalMark() {
  return <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path d="M4 25L11 18L16 22L25 9L32 13" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M4 30H32M4 7V30" stroke="currentColor" strokeWidth="1.5" opacity=".45" strokeLinecap="round"/>
    <circle cx="25" cy="9" r="3" fill="currentColor"/>
  </svg>;
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const pageTitles: Record<string, string> = { "/about": "About", "/markets": "Market explorer", "/live": "Live markets", "/movers": "Movers", "/anomalies": "Anomalies", "/performance": "Forecast Performance" };
  const crossMarket = path === "/cross-market" || path.startsWith("/cross-market/");
  const current = crossMarket ? "Arbitrage Watch" : navigation.find((item) => item.href === path)?.label ?? pageTitles[path] ?? "Market detail";
  return <div className="app-shell">
    {open && <button className="sidebar-overlay" aria-label="Close navigation" onClick={() => setOpen(false)}/>}
    <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
      <Link href="/" className="brand" onClick={() => setOpen(false)}>
        <span className="brand-mark"><SignalMark/></span>
        <span><strong>DeepSignal</strong><small>MARKET INTELLIGENCE</small></span>
      </Link>
      <button className="close-menu" aria-label="Close navigation" onClick={() => setOpen(false)}><X size={20}/></button>
      <div className="nav-caption">WORKSPACE</div>
      <nav aria-label="Main navigation" className="main-nav">
        {navigation.map(({ href, label, icon: Icon }) => <Link key={href} href={href}
          className={path === href || (href === "/markets" && /^\/(?:markets|live)\//.test(path)) || (href === "/cross-market" && crossMarket) ? "nav-link active" : "nav-link"}
          onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined}>
          <Icon size={19} strokeWidth={1.8}/><span>{label}</span>
        </Link>)}
      </nav>
      <div className="sidebar-bottom">
        <Link href="/about" className={path === "/about" ? "nav-link active" : "nav-link"} onClick={() => setOpen(false)}><CircleHelp size={19}/><span>About DeepSignal</span></Link>
        <div className="workspace-card">
          <span className="workspace-icon"><Activity size={19}/></span>
          <span><strong>Market workspace</strong><small><i className="status-dot"/> {crossMarket ? "Polymarket and Kalshi" : "Polymarket data"}</small></span>
        </div>
      </div>
    </aside>
    <div className="main-column">
      <header className="topbar">
        <button className="menu-button" aria-label="Open navigation" onClick={() => setOpen(true)}><Menu size={22}/></button>
        <div className="breadcrumbs"><span>Workspace</span><span className="crumb-divider">/</span><strong>{current}</strong></div>
        <div className="topbar-right"><Link className="help-link" href="/about" aria-label="About DeepSignal"><BookOpen size={18}/></Link></div>
      </header>
      <main className="main-content">{children}</main>
      <footer className="footer"><span>DeepSignal · Prediction market intelligence</span><Link href="/about">About <ArrowUpRight size={13}/></Link></footer>
    </div>
  </div>;
}
