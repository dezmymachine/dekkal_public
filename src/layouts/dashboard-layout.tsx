import { useState } from "react";
import { BarChart3, Brain, FileText, Gauge, Layers3, LogOut, Menu, Settings, X } from "lucide-react";
import { NavLink, Outlet } from "react-router";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";

const navItems = [
  { to: "/dashboard", label: "Underwriting", icon: Gauge, end: true },
  { to: "/dashboard/portfolio", label: "Portfolio", icon: Layers3 },
  { to: "/dashboard/ai-tools", label: "AI Tools", icon: Brain },
  { to: "/dashboard/reports", label: "Reports", icon: FileText },
  { to: "/dashboard/settings", label: "Settings", icon: Settings },
];

export function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <main className="min-h-screen bg-porcelain text-ink">
      <div className="grid min-h-screen lg:grid-cols-[280px_1fr]">
        <aside className="hidden border-r border-slate-200 bg-white/85 p-5 backdrop-blur-xl lg:block">
          <SidebarContent onNavigate={() => setSidebarOpen(false)} />
        </aside>

        {sidebarOpen ? (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              aria-label="Close dashboard navigation"
              className="absolute inset-0 bg-ink/45"
              type="button"
              onClick={() => setSidebarOpen(false)}
            />
            <aside className="relative z-10 flex h-full w-[min(86vw,320px)] flex-col border-r border-slate-200 bg-white p-5 shadow-2xl">
              <div className="mb-8 flex items-center justify-between">
                <BrandMark />
                <Button
                  aria-label="Close dashboard navigation"
                  className="rounded-full"
                  size="icon"
                  variant="outline"
                  onClick={() => setSidebarOpen(false)}
                >
                  <X size={18} />
                </Button>
              </div>
              <SidebarContent onNavigate={() => setSidebarOpen(false)} hideBrand />
            </aside>
          </div>
        ) : null}

        <section className="min-w-0">
          <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-200 bg-porcelain/90 px-4 py-4 backdrop-blur-xl lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                aria-label="Open dashboard navigation"
                className="shrink-0 rounded-full lg:hidden"
                size="icon"
                variant="outline"
                onClick={() => setSidebarOpen(true)}
              >
                <Menu size={18} />
              </Button>
              <div className="min-w-0">
              <p className="text-xs uppercase tracking-[0.24em] text-lead">Dëkkal Command Center</p>
                <h1 className="mt-1 truncate text-lg font-medium text-ink sm:text-xl">Flood-risk underwriting</h1>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button className="hidden rounded-full bg-mercury-blue text-white hover:bg-mercury-blue/90 sm:inline-flex">
                <BarChart3 size={16} />
                Pilot mode
              </Button>
            </div>
          </header>
          <Outlet />
        </section>
      </div>
    </main>
  );
}

function SidebarContent({
  hideBrand = false,
  onNavigate,
}: {
  hideBrand?: boolean;
  onNavigate: () => void;
}) {
  return (
    <>
      {!hideBrand ? <BrandMark /> : null}
      <nav className={hideBrand ? "grid gap-2" : "mt-10 grid gap-2"}>
        {navItems.map((item) => (
          <NavLink
            to={item.to}
            end={item.end}
            key={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-3xl px-4 py-3 text-sm transition ${
                isActive ? "bg-ghost-blue/50 text-mercury-blue" : "text-slate-600 hover:bg-slate-100 hover:text-ink"
              }`
            }
          >
            <item.icon size={18} />
            {item.label}
          </NavLink>
        ))}
      </nav>
      <Button asChild variant="outline" className="mt-10 w-full rounded-full">
        <NavLink to="/" onClick={onNavigate}>
          <LogOut size={16} />
          Back to site
        </NavLink>
      </Button>
    </>
  );
}
