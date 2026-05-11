"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch } from "@/lib/api";
import {
  DeploymentForm,
  type SubmittedDeployment,
} from "@/components/deployment-form";
import { DeploymentProgress } from "@/components/deployment-progress";

const STORAGE_KEY = "pulse.deploySubmissions";
const MAX_ITEMS = 10;
const POLL_INTERVAL_MS = 5000;
const TERMINAL = new Set([
  "completed",
  "failed",
  "failed_build",
  "failed_manifest",
  "rejected",
  "dry_run",
]);

function loadFromStorage(): SubmittedDeployment[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function DeployView() {
  const [submissions, setSubmissions] = useState<SubmittedDeployment[]>([]);
  const submissionsRef = useRef<SubmittedDeployment[]>([]);

  useEffect(() => {
    submissionsRef.current = submissions;
  }, [submissions]);

  useEffect(() => {
    setSubmissions(loadFromStorage());
  }, []);

  const persist = useCallback((next: SubmittedDeployment[]) => {
    setSubmissions(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // localStorage unavailable (private mode); ignore
    }
  }, []);

  // Poll the public track endpoint for each non-terminal submission and merge
  // status updates back into state + localStorage. Stops polling individual
  // cards once they reach a terminal state; full loop stops when no card
  // remains active.
  useEffect(() => {
    const tick = async () => {
      const current = submissionsRef.current;
      const active = current.filter(
        (s) => s.trackToken && !TERMINAL.has(s.status)
      );
      if (active.length === 0) return;
      const results = await Promise.all(
        active.map(async (s) => {
          try {
            const res = await apiFetch(
              `/api/deployments/track/${s.trackToken}`
            );
            if (!res.ok) return null;
            const fresh = (await res.json()) as Partial<SubmittedDeployment>;
            return { token: s.trackToken!, fresh };
          } catch {
            return null;
          }
        })
      );
      const updates = new Map(
        results
          .filter((r): r is { token: string; fresh: Partial<SubmittedDeployment> } => !!r)
          .map((r) => [r.token, r.fresh])
      );
      if (updates.size === 0) return;
      const next = current.map((s) => {
        const fresh = s.trackToken ? updates.get(s.trackToken) : undefined;
        return fresh ? { ...s, ...fresh } : s;
      });
      const changed = next.some((s, i) => s.status !== current[i]?.status);
      if (changed) persist(next);
    };
    const id = window.setInterval(tick, POLL_INTERVAL_MS);
    void tick();
    return () => window.clearInterval(id);
  }, [persist]);

  const handleSubmitted = (dep: SubmittedDeployment) => {
    const deduped = submissions.filter((s) => s._id !== dep._id);
    persist([dep, ...deduped].slice(0, MAX_ITEMS));
  };

  const handleClear = () => persist([]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="min-w-0 rounded-2xl border bg-card p-6 shadow-sm">
        <DeploymentForm onSubmitted={handleSubmitted} />
      </div>
      <div className="min-w-0">
        <DeploymentProgress submissions={submissions} onClear={handleClear} />
      </div>
    </div>
  );
}
