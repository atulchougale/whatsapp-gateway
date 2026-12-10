import { Navigate, Route, Routes } from "react-router";
import { AdminAuthProvider } from "./adminAuth";
import AdminLayout, { RequireAdmin } from "./AdminLayout";
import AdminLogin from "./AdminLogin";
import Dashboard from "./pages/Dashboard";
import { UserDetail, Users } from "./pages/Users";
import { Audit, Messages, Payments, Sessions, Subscriptions, Webhooks } from "./pages/Lists";
import { Coupons, Plans, Security, Settings } from "./pages/Config";
import Pages from "./pages/LegalPages";

// Loaded only when someone opens /admin (separate bundle chunk).
export default function AdminApp() {
  return (
    <AdminAuthProvider>
      <Routes>
        <Route path="login" element={<AdminLogin />} />
        <Route element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
          <Route index element={<Dashboard />} />
          <Route path="users" element={<Users />} />
          <Route path="users/:id" element={<UserDetail />} />
          <Route path="sessions" element={<Sessions />} />
          <Route path="messages" element={<Messages />} />
          <Route path="plans" element={<Plans />} />
          <Route path="coupons" element={<Coupons />} />
          <Route path="payments" element={<Payments />} />
          <Route path="subscriptions" element={<Subscriptions />} />
          <Route path="webhooks" element={<Webhooks />} />
          <Route path="settings" element={<Settings />} />
          <Route path="pages" element={<Pages />} />
          <Route path="audit" element={<Audit />} />
          <Route path="security" element={<Security />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Route>
      </Routes>
    </AdminAuthProvider>
  );
}
