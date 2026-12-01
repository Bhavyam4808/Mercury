import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { ToastProvider } from "./components/ui/Toast";
import { AppShell } from "./components/AppShell";
import { LoadingState } from "./components/ui/LoadingState";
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
  const { user, loading } = useAuth();
  if (loading) return <LoadingState label="Authenticating" />;
  if (!user) return <Navigate to={loginPath} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return <AppShell>{children}</AppShell>;
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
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
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
