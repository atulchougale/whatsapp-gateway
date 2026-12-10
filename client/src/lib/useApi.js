import { useCallback, useEffect, useRef, useState } from "react";
import { userClient } from "./api";

// Loads `path` on mount; `reload()` fetches again. `poll` (ms) refreshes quietly.
// `client` picks the user (default) or admin API client.
export function useApi(path, { poll = 0, enabled = true, client = userClient } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!!enabled);
  const alive = useRef(true);

  const load = useCallback(
    async (quiet = false) => {
      if (!path || !enabled) return;
      if (!quiet) setLoading(true);
      try {
        const json = await client.api(path);
        if (alive.current) {
          setData(json.data);
          setError(null);
        }
      } catch (err) {
        if (alive.current) setError(err);
      } finally {
        if (alive.current) setLoading(false);
      }
    },
    [path, enabled, client],
  );

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!poll || !enabled) return undefined;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load(true);
    }, poll);
    return () => clearInterval(t);
  }, [poll, load, enabled]);

  return { data, error, loading, reload: load, setData };
}
