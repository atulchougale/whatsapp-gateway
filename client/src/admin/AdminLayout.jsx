import { useState } from "react";
import { NavLink, Navigate, Outlet, useLocation } from "react-router";
import { Loading } from "../components/ui";
import { maskMobile } from "../lib/format";
import { useAdminAuth } from "./adminAuth";

const NAV = [
  { to: "/admin", label: "Dashboard", end: true },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/sessions", label: "WhatsApp sessions" },
  { to: "/admin/messages", label: "Messages" },
  { to: "/admin/plans", label: "Plans" },
  { to: "/admin/coupons", label: "Coupons" },
  { to: "/admin/payments", label: "Payments" },
  { to: "/admin/subscriptions", label: "Subscriptions" },
  { to: "/admin/webhooks", label: "Webhooks" },
  { to: "/admin/settings", label: "Settings" },
  { to: "/admin/pages", label: "Legal pages" },
  { to: "/admin/audit", label: "Audit log" },
  { to: "/admin/security", label: "Security" },
];

export function RequireAdmin({ children }) {
  const { admin, ready } = useAdminAuth();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!admin) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  return children;
}

export default function AdminLayout() {
  const { admin, logout } = useAdminAuth();
  const [open, setOpen] = useState(false);

  const nav = (
    <nav className="space-y-0.5">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.end}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            `block rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-white/10 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`
          }
        >
          {n.label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-60 shrink-0 flex-col bg-slate-900 p-4 lg:flex">
        <div className="mb-6 flex items-center gap-2 px-2 font-bold text-white">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /> MsgBridge <span className="rounded bg-amber-500 px-1.5 text-xs text-slate-900">Admin</span>
        </div>
        {nav}
        <div className="mt-auto border-t border-white/10 pt-4">
          <p className="truncate px-2 text-sm text-white">{admin?.name}</p>
          <p className="px-2 text-xs text-slate-400">{maskMobile(admin?.mobile)}</p>
          <button type="button" onClick={logout} className="mt-3 w-full rounded-lg px-3 py-2 text-left text-sm text-slate-300 hover:bg-white/5">Log out</button>
        </div>
      </aside>

      <div className="flex items-center justify-between bg-slate-900 px-4 py-3 text-white lg:hidden">
        <span className="font-bold">MsgBridge Admin</span>
        <button type="button" onClick={() => setOpen(!open)} className="rounded-lg px-3 py-1.5 text-sm ring-1 ring-white/30" aria-expanded={open}>Menu</button>
      </div>
      {open && (
        <div className="bg-slate-900 p-4 lg:hidden">
          {nav}
          <button type="button" onClick={logout} className="mt-2 w-full rounded-lg px-3 py-2 text-left text-sm text-slate-300">Log out</button>
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto max-w-6xl"><Outlet /></div>
      </main>
    </div>
  );
}
