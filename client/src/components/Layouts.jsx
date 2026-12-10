import { useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../lib/auth";
import { maskMobile } from "../lib/format";
import { Loading } from "./ui";

export const BRAND = "MsgBridge";

export function Logo({ to = "/" }) {
  return (
    <Link to={to} className="flex items-center gap-2 font-bold text-slate-900">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      <span>{BRAND}</span>
    </Link>
  );
}

export function PublicLayout() {
  const { user } = useAuth();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Logo />
          <nav className="flex items-center gap-1 text-sm sm:gap-4">
            <Link to="/#pricing" className="hidden px-2 py-1 text-slate-600 hover:text-slate-900 sm:block">Pricing</Link>
            <Link to="/docs" className="px-2 py-1 text-slate-600 hover:text-slate-900">API docs</Link>
            {user ? (
              <Link to="/app" className="rounded-lg bg-brand-700 px-3 py-1.5 font-medium text-white hover:bg-brand-800">Dashboard</Link>
            ) : (
              <>
                <Link to="/login" className="px-2 py-1 text-slate-600 hover:text-slate-900">Log in</Link>
                <Link to="/register" className="rounded-lg bg-brand-700 px-3 py-1.5 font-medium text-white hover:bg-brand-800">Sign up</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-slate-500">
        <p>© {new Date().getFullYear()} {BRAND}. Not affiliated with WhatsApp or Meta.</p>
        <nav className="flex flex-wrap gap-4">
          <Link to="/terms" className="hover:text-slate-800">Terms</Link>
          <Link to="/privacy" className="hover:text-slate-800">Privacy</Link>
          <Link to="/refund" className="hover:text-slate-800">Refunds</Link>
          <Link to="/contact" className="hover:text-slate-800">Contact</Link>
        </nav>
      </div>
    </footer>
  );
}

export function AuthCard({ title, subtitle, children }) {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

// Logged-out users go to /login and come back afterwards.
export function RequireAuth({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}

// Logged-in users skip login/register pages.
export function GuestOnly({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return <Loading />;
  if (user) return <Navigate to="/app" replace />;
  return children;
}

const NAV = [
  { to: "/app", label: "Overview", icon: "▦", end: true },
  { to: "/app/whatsapp", label: "WhatsApp", icon: "◉" },
  { to: "/app/messages", label: "Messages", icon: "✉" },
  { to: "/app/tokens", label: "API tokens", icon: "⚿" },
  { to: "/app/webhooks", label: "Webhooks", icon: "⇄" },
  { to: "/app/plans", label: "Plans", icon: "★" },
  { to: "/app/billing", label: "Billing", icon: "₹" },
  { to: "/app/profile", label: "Profile", icon: "☺" },
];

export function AppLayout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);

  const nav = (
    <nav className="space-y-1">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.end}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
              isActive ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`
          }
        >
          <span className="w-4 text-center" aria-hidden="true">{n.icon}</span>
          {n.label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white p-4 lg:flex">
        <div className="mb-6 px-2"><Logo to="/app" /></div>
        {nav}
        <div className="mt-auto border-t border-slate-100 pt-4">
          <p className="truncate px-2 text-sm font-medium text-slate-800">{user?.name}</p>
          <p className="px-2 text-xs text-slate-500">{maskMobile(user?.mobile)}</p>
          <button type="button" onClick={() => logout()} className="mt-3 w-full rounded-lg px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-100">
            Log out
          </button>
        </div>
      </aside>

      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <Logo to="/app" />
        <button type="button" onClick={() => setOpen(!open)} className="rounded-lg px-3 py-1.5 text-sm ring-1 ring-slate-300" aria-expanded={open}>
          Menu
        </button>
      </div>
      {open && (
        <div className="border-b border-slate-200 bg-white p-4 lg:hidden">
          {nav}
          <button type="button" onClick={() => logout()} className="mt-2 w-full rounded-lg px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-100">Log out</button>
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto max-w-5xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
