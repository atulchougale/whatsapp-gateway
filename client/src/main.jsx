import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import "./index.css";
import { AppLayout, GuestOnly, PublicLayout, RequireAuth } from "./components/Layouts";
import { Loading } from "./components/ui";
import { AuthProvider } from "./lib/auth";
import Home from "./pages/public/Home";
import { ForgotPassword, Login, Register } from "./pages/public/Auth";
import { Docs, LegalPage } from "./pages/public/Content";
import Overview from "./pages/app/Overview";
import WhatsApp from "./pages/app/WhatsApp";
import Plans from "./pages/app/Plans";
import Tokens from "./pages/app/Tokens";
import Messages from "./pages/app/Messages";
import Webhooks from "./pages/app/Webhooks";
import { Billing, Profile } from "./pages/app/Account";

const AdminApp = lazy(() => import("./admin/AdminApp"));

function NotFound() {
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-2xl font-bold text-slate-900">Page not found</h1>
      <a href="/" className="mt-4 inline-block text-brand-700 hover:underline">Go home</a>
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route index element={<Home />} />
            <Route path="docs" element={<Docs />} />
            {["terms", "privacy", "refund", "contact"].map((slug) => (
              <Route key={slug} path={slug} element={<LegalPage slug={slug} />} />
            ))}
            <Route path="login" element={<GuestOnly><Login /></GuestOnly>} />
            <Route path="register" element={<GuestOnly><Register /></GuestOnly>} />
            <Route path="forgot-password" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
            <Route path="*" element={<NotFound />} />
          </Route>

          <Route path="admin/*" element={<Suspense fallback={<Loading />}><AdminApp /></Suspense>} />

          <Route path="app" element={<RequireAuth><AppLayout /></RequireAuth>}>
            <Route index element={<Overview />} />
            <Route path="whatsapp" element={<WhatsApp />} />
            <Route path="plans" element={<Plans />} />
            <Route path="tokens" element={<Tokens />} />
            <Route path="messages" element={<Messages />} />
            <Route path="webhooks" element={<Webhooks />} />
            <Route path="billing" element={<Billing />} />
            <Route path="profile" element={<Profile />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
