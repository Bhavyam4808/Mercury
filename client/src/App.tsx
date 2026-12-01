import { Component, type ErrorInfo, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { ToastProvider } from "./components/ui/Toast";
import { AppShell } from "./components/AppShell";
import { LoadingState } from "./components/ui/LoadingState";
import { Button } from "./components/ui/Button";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { DashboardPage } from "./pages/DashboardPage";
import { PlayersPage } from "./pages/PlayersPage";
import { ParticipantDetailPage } from "./pages/ParticipantDetailPage";
import { AuctionGroundPage } from "./pages/AuctionGroundPage";
import { MyTeamPage } from "./pages/MyTeamPage";
import { WalletPage } from "./pages/WalletPage";
import { ActivityPage } from "./pages/ActivityPage";
import { ProfilePage } from "./pages/ProfilePage";
import { AdminPage } from "./pages/AdminPage";
import type { UserRole } from "./lib/types";

function Protected({
  children,
  roles,
  loginPath = "/login",
}: {
  children: ReactNode;
  roles?: UserRole[];
  loginPath?: string;
}) {
  const { user, loading, authError, refreshMe } = useAuth();
  if (loading) return <LoadingState label="Authenticating" />;
  if (authError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4">
        <section className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Unable to verify your session</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">{authError}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button onClick={() => void refreshMe()}>Try again</Button>
            <Link to={loginPath} className="text-sm font-medium underline underline-offset-2">
              Return to sign in
            </Link>
          </div>
        </section>
      </main>
    );
  }
  if (!user) return <Navigate to={loginPath} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return <AppShell>{children}</AppShell>;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Application route failed to render", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4">
          <section className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">This page could not load</h1>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              An unexpected error interrupted this page. Reload it or return to sign in.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button onClick={() => window.location.reload()}>Reload page</Button>
              <a href="/login" className="text-sm font-medium underline underline-offset-2">
                Return to sign in
              </a>
            </div>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AppErrorBoundary>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/admin/login" element={<Navigate to="/login?portal=admin" replace />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/dashboard" element={<Protected><DashboardPage /></Protected>} />
              <Route path="/players" element={<Protected><PlayersPage /></Protected>} />
              <Route path="/players/:id" element={<Protected><ParticipantDetailPage /></Protected>} />
              <Route path="/auction" element={<Protected><AuctionGroundPage /></Protected>} />
              <Route path="/team" element={<Protected roles={["OWNER"]}><MyTeamPage /></Protected>} />
              <Route path="/wallet" element={<Protected roles={["OWNER"]}><WalletPage /></Protected>} />
              <Route path="/activity" element={<Protected><ActivityPage /></Protected>} />
              <Route path="/profile" element={<Protected roles={["PARTICIPANT"]}><ProfilePage /></Protected>} />
              <Route
                path="/admin"
                element={<Protected roles={["ADMIN"]} loginPath="/admin/login"><AdminPage /></Protected>}
              />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </AuthProvider>
        </AppErrorBoundary>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
