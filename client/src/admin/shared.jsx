import { useState } from "react";
import { adminClient } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Button } from "../components/ui";

export const useAdminApi = (path, opts = {}) => useApi(path, { ...opts, client: adminClient });

export function Pager({ page, total, limit = 20, onPage }) {
  const pages = Math.max(1, Math.ceil((total || 0) / limit));
  if (pages <= 1) return <p className="mt-4 text-right text-xs text-slate-400">{total || 0} total</p>;
  return (
    <div className="mt-4 flex items-center justify-end gap-2 text-sm">
      <span className="mr-auto text-xs text-slate-400">{total} total</span>
      <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <span className="text-slate-500">{page} / {pages}</span>
      <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </div>
  );
}

export function Filter({ options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o || "all"}
          type="button"
          onClick={() => onChange(o)}
          className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${value === o ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
        >
          {(o || "all").replace(/_/g, " ")}
        </button>
      ))}
    </div>
  );
}

// Paged list with an optional status filter: returns query state + data.
export function usePagedList(base, { extra = {}, filterKey = "status" } = {}) {
  const [page, setPage] = useState(1);
  const [status, setStatusRaw] = useState("");
  const q = new URLSearchParams({ page: String(page), limit: "20", ...(status ? { [filterKey]: status } : {}), ...extra });
  const res = useAdminApi(`${base}?${q}`);
  const setStatus = (s) => {
    setStatusRaw(s);
    setPage(1);
  };
  return { ...res, page, setPage, status, setStatus };
}

export const SESSION_COLOR = {
  connected: "green",
  pairing: "blue",
  reconnecting: "amber",
  disconnected: "red",
  logged_out: "red",
  paused: "amber",
  mismatch: "red",
  idle: "gray",
};
