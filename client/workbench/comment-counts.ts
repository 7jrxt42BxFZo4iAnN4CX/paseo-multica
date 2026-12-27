import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { issueCommentCountsRpc } from "../../shared/contracts";
import { useWorkbench } from "./context";

export function seenCommentKey(serverId: string | undefined, workspaceId: string | undefined, issueId: string): string {
  return `${serverId ?? ""}:${workspaceId ?? ""}:${issueId}`;
}

const SEEN_KEY = "multica.seenComments";

type LocalStore = { getItem(key: string): string | null; setItem(key: string, value: string): void };

function localStore(): LocalStore | null {
  return (globalThis as { localStorage?: LocalStore }).localStorage ?? null;
}

let seenMemory: Record<string, number> | null = null;

function loadSeen(): Record<string, number> {
  if (seenMemory) return seenMemory;
  try {
    const raw = localStore()?.getItem(SEEN_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "number" && Number.isFinite(value)) out[key] = Math.max(0, Math.floor(value));
      }
      seenMemory = out;
      return out;
    }
  } catch {
    // ignore corrupted storage
  }
  seenMemory = {};
  return seenMemory;
}

/** Last known comment count for a scoped issue key when its detail was last opened. */
export function readSeenCommentCount(key: string): number | null {
  const value = loadSeen()[key];
  return typeof value === "number" ? value : null;
}

export function markCommentsSeen(key: string, count: number): void {
  const seen = loadSeen();
  const next = Math.max(0, Math.floor(count));
  if (seen[key] === next) return;
  seen[key] = next;
  try {
    localStore()?.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // storage unavailable: memory map still covers this session
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Fetch comment counts for a set of issues (daemon caches per issue briefly). */
export function useCommentCounts(issueIds: string[], version: number | string): Record<string, number> {
  const fetchCounts = useRpc(issueCommentCountsRpc);
  const fetchRef = useRef(fetchCounts);
  fetchRef.current = fetchCounts;
  const ctx = useWorkbench();
  const serverId = ctx.server?.id;
  const workspaceId = ctx.workspaceId;
  const key = [...new Set(issueIds)].sort().join(",");
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!key) {
      setCounts((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    let alive = true;
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      const ids = key.split(",");
      const merged: Record<string, number> = {};
      try {
        for (const part of chunk(ids, 200)) {
          const result = await fetchRef.current({
            issueIds: part,
            serverId,
            workspaceId: workspaceId || undefined,
          });
          Object.assign(merged, result.counts ?? {});
        }
        if (!alive) return;
        setCounts((prev) => {
          const prevKeys = Object.keys(prev);
          const nextKeys = Object.keys(merged);
          if (prevKeys.length === nextKeys.length && nextKeys.every((id) => prev[id] === merged[id])) return prev;
          return merged;
        });
      } catch {
        // keep previous counts; the next poll retries
      } finally {
        inFlight = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key, version, serverId, workspaceId]);

  return counts;
}
