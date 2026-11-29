import { useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Users,
  Gavel,
  Shield,
  Wallet,
  Activity,
  UserCircle,
  Settings,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { Button } from "./ui/Button";
import { Badge } from "./ui/Badge";

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["ADMIN", "OWNER", "PARTICIPANT"] },
    { to: "/players", label: "Players", icon: Users, roles: ["ADMIN", "OWNER", "PARTICIPANT"] },
    { to: "/auction", label: "Auction", icon: Gavel, roles: ["ADMIN", "OWNER", "PARTICIPANT"] },
    { to: "/team", label: "My Team", icon: Shield, roles: ["OWNER"] },
    { to: "/wallet", label: "Wallet", icon: Wallet, roles: ["OWNER"] },
    { to: "/activity", label: "Activity", icon: Activity, roles: ["ADMIN", "OWNER", "PARTICIPANT"] },
    { to: "/profile", label: "Profile", icon: UserCircle, roles: ["PARTICIPANT"] },
    { to: "/admin", label: "Admin", icon: Settings, roles: ["ADMIN"] },
  ].filter((item) => user && item.roles.includes(user.role));

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-page)]">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <NavLink to="/dashboard" className="flex items-baseline gap-2">
              <span className="text-base font-semibold tracking-tight text-[var(--color-black)]">
                KAIZEN
              </span>
              <span className="hidden text-xs text-[var(--text-muted)] sm:inline">
                Competitive Intelligence &amp; Auction Arena
              </span>
            </NavLink>

            <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-2 rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium transition-colors ${
                        isActive
                          ? "bg-[var(--bg-surface-secondary)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-secondary)] hover:text-[var(--text-primary)]"
                      }`
                    }
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {user && (
              <div className="hidden items-center gap-2 sm:flex">
                <span className="text-xs font-medium text-[var(--text-secondary)]">{user.name}</span>
                <Badge>{user.role}</Badge>
              </div>
            )}
            <Button variant="ghost" size="sm" onClick={handleLogout} className="hidden sm:inline-flex">
              <LogOut className="h-4 w-4" strokeWidth={1.5} />
              <span>Logout</span>
            </Button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] lg:hidden cursor-pointer"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-4 w-4" strokeWidth={1.5} /> : <Menu className="h-4 w-4" strokeWidth={1.5} />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 py-3 lg:hidden">
            <nav className="flex flex-col gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium ${
                        isActive
                          ? "bg-[var(--bg-surface-secondary)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)]"
                      }`
                    }
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
              <button
                type="button"
                onClick={handleLogout}
                className="mt-2 flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] cursor-pointer"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.5} />
                <span>Logout</span>
              </button>
            </nav>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
