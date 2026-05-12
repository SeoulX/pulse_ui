"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { mutate } from "swr";
import { Rocket, AlertTriangle, Copy, Check, ExternalLink } from "lucide-react";
import { useAuth } from "@/components/auth-context";

const ALLOWED_WORKSPACE = "metawhale";

function validateWorkspace(input: string): string | null {
  const v = input.trim();
  if (!v) return "Repo is required.";
  const urlMatch = v.match(/bitbucket\.org[:/]([\w-]+)\//);
  if (urlMatch && urlMatch[1] !== ALLOWED_WORKSPACE) {
    return `Only '${ALLOWED_WORKSPACE}' workspace is allowed (got '${urlMatch[1]}').`;
  }
  const slashMatch = v.match(/^([\w-]+)\/[\w._-]+$/);
  if (slashMatch && slashMatch[1] !== ALLOWED_WORKSPACE) {
    return `Only '${ALLOWED_WORKSPACE}' workspace is allowed (got '${slashMatch[1]}').`;
  }
  return null;
}

const WORKLOAD_KINDS = [
  { value: "Deployment", label: "Deploy" },
  { value: "StatefulSet", label: "STS" },
  { value: "ScaledJob", label: "SJ" },
  { value: "CronJob", label: "CJ" },
] as const;

const KIND_DESCRIPTIONS: Record<string, string> = {
  Deployment:
    "Stateless replicas — pods can be killed and rescheduled anywhere. The shape for APIs, UIs, and most workers.",
  StatefulSet:
    "Pods with stable identity + per-replica persistent volume. Use only when the app owns state on disk (DBs, brokers).",
  ScaledJob:
    "KEDA-driven jobs that scale per queue/event (Redis list, Kafka, etc.). Used by the data-collection scrapers.",
  CronJob:
    "Time-scheduled job (cron expression). Runs to completion, not long-lived. For nightly reports, cleanups, etc.",
};

const ROLES = [
  { value: "API", label: "API" },
  { value: "UI", label: "UI" },
  { value: "Streamlit", label: "Streamlit" },
  { value: "Worker", label: "Worker" },
] as const;

const ROLE_DEFAULT_PORT: Record<string, number> = {
  API: 8000,
  UI: 3000,
  Streamlit: 8501,
  Worker: 8000,
};

const ROLE_DESCRIPTIONS: Record<string, string> = {
  API: "HTTP API server on port 8000. Gets service + ingress + cert + HPA. Toggle the checkbox below if it also ships a background worker (separate Dockerfile.worker, runs alongside).",
  UI: "Static frontend (built Next.js, nginx, Vite). Service + ingress, no envFrom — runtime env vars are not used.",
  Streamlit:
    "Streamlit dashboard (port 8501, `streamlit run`). API-shaped (envFrom + ingress) so it can hit DB/Redis. Bound to internal-tools UX, not for end users.",
  Worker:
    "Long-running background processor (queue consumer, scheduler). No service, no ingress — env-only inputs. Use this when there is no HTTP API at all.",
};

const TEAMS = [
  { value: "Backend", label: "Backend", hint: "<cluster>/<app>/" },
  { value: "Frontend", label: "Frontend", hint: "<cluster>/<app>/" },
  { value: "DC/ML", label: "DC/ML", hint: "<cluster>/data-collection/<app>/" },
] as const;

const CLUSTERS = ["kl-1", "kl-2"] as const;

const ENVIRONMENTS = [
  { value: "staging", label: "staging", tag: "v0.0.0-alpha" },
  { value: "production", label: "production", tag: "v0.0.0" },
] as const;

// Route53 zones available to devs. external-dns in kl-1 watches Ingress
// resources and writes A records under whichever zone is selected. Order
// puts the de-facto default first.
const DOMAIN_ZONES = [
  "media-meter.in",
  "media-meter.com",
  "sekond.io",
  "scoup.app",
  "salina.app",
  "metawhale.app",
] as const;

type WorkloadKind = (typeof WORKLOAD_KINDS)[number]["value"];
type Role = (typeof ROLES)[number]["value"];
type Team = (typeof TEAMS)[number]["value"];
type Cluster = (typeof CLUSTERS)[number];
type Environment = (typeof ENVIRONMENTS)[number]["value"];
type DomainZone = (typeof DOMAIN_ZONES)[number];

const inputClass =
  "w-full rounded-xl border bg-background px-4 py-2.5 text-sm outline-none transition-all focus:border-[#e8871e] focus:ring-2 focus:ring-[#e8871e]/20 dark:focus:border-[#2a7f9e] dark:focus:ring-[#2a7f9e]/20";

const pillBase =
  "rounded-xl border px-4 py-2 text-sm font-medium transition-all";
const pillActive =
  "border-[#e8871e] bg-[#e8871e]/10 text-[#e8871e] dark:border-[#2a7f9e] dark:bg-[#2a7f9e]/10 dark:text-[#5ab4c5]";
const pillIdle = "border-border hover:bg-muted";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface SubmittedDeployment {
  _id: string;
  repoSlug: string;
  team: string;
  workloadKind: string;
  role: string | null;
  cluster: string;
  environments: string[];
  envVars?: Record<string, string>;
  domain?: string | null;
  manifestPath?: string;
  status: string;
  error?: string | null;
  requestedBy: string;
  createdAt: string;
  trackToken?: string;
  trackUrl?: string;
}

interface DeploymentFormProps {
  onSubmitted?: (dep: SubmittedDeployment) => void;
}

export function DeploymentForm({ onSubmitted }: DeploymentFormProps = {}) {
  const { user } = useAuth();
  const [requestedBy, setRequestedBy] = useState("");
  const [repoUrl, setRepoUrl] = useState("");

  useEffect(() => {
    if (user?.email && !requestedBy) setRequestedBy(user.email);
  }, [user?.email, requestedBy]);
  const [team, setTeam] = useState<Team>("Backend");
  const [workloadKind, setWorkloadKind] = useState<WorkloadKind>("Deployment");
  const [role, setRole] = useState<Role>("API");
  const [withWorker, setWithWorker] = useState(false);
  const [cluster, setCluster] = useState<Cluster>("kl-1");
  const [environments, setEnvironments] = useState<Environment[]>(["staging"]);
  const [envVarsStaging, setEnvVarsStaging] = useState("");
  const [envVarsProduction, setEnvVarsProduction] = useState("");
  const [domain, setDomain] = useState("");
  const [domainZone, setDomainZone] = useState<DomainZone>("media-meter.in");
  const [port, setPort] = useState(8000);
  const [showFrontendEnv, setShowFrontendEnv] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [lastSubmitted, setLastSubmitted] = useState<SubmittedDeployment | null>(
    null
  );
  const [lastConflictStrategy, setLastConflictStrategy] = useState<
    string | null
  >(null);
  const [copied, setCopied] = useState(false);

  const isDeployment = workloadKind === "Deployment";
  const envsDisabled = environments.length === 0;
  const isFrontend = team === "Frontend";
  const isDcMl = team === "DC/ML";
  // DC/ML + ScaledJob is implicitly multi-worker — devops/workers.yaml owns
  // port/domain/env-vars, so the form hides them.
  const isMultiWorker = isDcMl && workloadKind === "ScaledJob";
  const envRequired = !isFrontend && !isMultiWorker;
  const envVisible = (!isFrontend || showFrontendEnv) && !isMultiWorker;
  const stagingPicked = environments.includes("staging");
  const productionPicked = environments.includes("production");
  // Port is relevant only when there's a service AND the form owns the value.
  const portUsed = isDeployment && role !== "Worker" && !isMultiWorker;
  const domainUsed = isDeployment && !isMultiWorker;
  // Role row hidden entirely for Multi-Worker (DC/ML scaledjob) — role is implied.
  const roleRowVisible = isDeployment && !isMultiWorker;

  const availableRoles = isFrontend
    ? ROLES.filter((r) => r.value === "UI")
    : ROLES.filter((r) => r.value !== "UI");
  const availableKinds = isFrontend
    ? WORKLOAD_KINDS.filter((k) => k.value === "Deployment")
    : isDcMl
      ? WORKLOAD_KINDS.filter((k) => k.value === "ScaledJob")
      : WORKLOAD_KINDS;

  useEffect(() => {
    if (isFrontend) {
      setRole("UI");
      setWorkloadKind("Deployment");
    } else if (isDcMl) {
      setWorkloadKind("ScaledJob");
      setShowFrontendEnv(false);
    } else {
      setRole((prev) => (prev === "UI" ? "API" : prev));
      setShowFrontendEnv(false);
    }
  }, [isFrontend, isDcMl]);

  useEffect(() => {
    // Default the container port from the selected role. Devs can still edit
    // afterward. Container args are derived backend-side from role.
    const portDef = ROLE_DEFAULT_PORT[role];
    if (portDef) setPort(portDef);
  }, [role]);

  const toggleEnv = (env: Environment) => {
    setEnvironments((prev) =>
      prev.includes(env) ? prev.filter((e) => e !== env) : [...prev, env]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLastSubmitted(null);
    setCopied(false);
    if (!EMAIL_RE.test(requestedBy.trim())) {
      setError("Enter a valid email.");
      return;
    }
    const wsError = validateWorkspace(repoUrl);
    if (wsError) {
      setError(wsError);
      return;
    }
    if (envsDisabled) {
      setError("Pick at least one environment.");
      return;
    }
    if (envRequired) {
      if (stagingPicked && !envVarsStaging.trim()) {
        setError(`Staging env vars are required for ${team}.`);
        return;
      }
      if (productionPicked && !envVarsProduction.trim()) {
        setError(`Production env vars are required for ${team}.`);
        return;
      }
    }
    setLoading(true);

    const envVarsPayload: Record<string, string> = {};
    if (stagingPicked && envVarsStaging.trim()) envVarsPayload.staging = envVarsStaging;
    if (productionPicked && envVarsProduction.trim()) envVarsPayload.production = envVarsProduction;


    try {
      const res = await apiFetch("/api/deployments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo_url: repoUrl,
          requested_by: requestedBy.trim(),
          team,
          workload_kind: workloadKind,
          role: isMultiWorker ? null : isDeployment ? role : null,
          with_worker: role === "API" && withWorker && !isMultiWorker,
          cluster,
          environments,
          env_vars: envVarsPayload,
          domain: domain.trim() || null,
          domain_zone: domainZone,
          port,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : data.detail?.message ?? "Failed to submit deployment"
        );
      }

      const data = await res.json();
      onSubmitted?.(data as SubmittedDeployment);
      setLastSubmitted(data as SubmittedDeployment);
      setLastConflictStrategy(data.planned?.conflict_strategy ?? null);
      setRepoUrl("");
      setTeam("Backend");
      setWorkloadKind("Deployment");
      setRole("API");
      setWithWorker(false);
      setCluster("kl-1");
      setEnvironments(["staging"]);
      setEnvVarsStaging("");
      setEnvVarsProduction("");
      setDomain("");
      setDomainZone("media-meter.in");
      setPort(8000);
      // keep requestedBy as-is for convenience on repeat submits
      mutate("/api/deployments");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <h3 className="text-lg font-semibold">New Deployment Request</h3>

      {error && (
        <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400">
          {error}
        </div>
      )}


      {lastSubmitted && lastSubmitted.trackUrl && (
        <div className="space-y-3 rounded-xl border border-green-200 bg-green-50 p-4 text-sm dark:border-green-900/50 dark:bg-green-900/20">
          <div className="text-green-800 dark:text-green-300">
            Request submitted for{" "}
            <span className="font-mono font-semibold">
              {lastSubmitted.repoSlug}
            </span>{" "}
            ({lastSubmitted.cluster},{" "}
            {lastSubmitted.environments.join(" + ")}). <strong>Waiting for DevOps approval</strong> — once approved,
            the webhook is registered and bootstrap tags are pushed. Jenkins then builds the image;
            manifest generation is phase 2 and still disabled.
          </div>
          {lastConflictStrategy === "delete_and_repush" && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-300">
              Bootstrap tag(s) already existed — plan is to{" "}
              <strong>delete and re-push</strong> them so Bitbucket fires the
              webhook. Safe because no release tags were found.
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-green-900 dark:text-green-300">
              Tracking link (never expires)
            </label>
            <div className="flex gap-2">
              <input
                readOnly
                value={
                  typeof window !== "undefined"
                    ? `${window.location.origin}${lastSubmitted.trackUrl}`
                    : lastSubmitted.trackUrl
                }
                className="flex-1 cursor-text rounded-lg border bg-background px-3 py-1.5 font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                onClick={async () => {
                  const url =
                    typeof window !== "undefined"
                      ? `${window.location.origin}${lastSubmitted.trackUrl}`
                      : lastSubmitted.trackUrl!;
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  } catch {
                    /* clipboard blocked; user can still copy manually */
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-green-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
              <a
                href={lastSubmitted.trackUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open
              </a>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">
            Requested By (email)
          </label>
          <input
            type="email"
            required
            value={requestedBy}
            onChange={(e) => setRequestedBy(e.target.value)}
            placeholder="dev@seven-gen.com"
            className={inputClass}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {user?.email
              ? "Prefilled from your account — change if you're submitting on someone else's behalf."
              : "Your email — we'll attach it to the request so the team knows who to ping."}
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium">
            Bitbucket Repository
          </label>
          <input
            type="text"
            required
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://bitbucket.org/metawhale/my_repo or my_repo"
            className={inputClass}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Workspace must be <code className="rounded bg-muted px-1 font-mono">metawhale</code> — paste the full Bitbucket URL or just the repo slug.
          </p>
        </div>

        {!isMultiWorker && (
          <div className="grid gap-3 sm:grid-cols-[1fr,7rem]">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium">
                Domain Zone
              </label>
              <select
                value={domainZone}
                disabled={!domainUsed}
                onChange={(e) => setDomainZone(e.target.value as DomainZone)}
                className={`${inputClass} ${
                  !domainUsed ? "cursor-not-allowed opacity-50" : ""
                }`}
              >
                {DOMAIN_ZONES.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">
                Public Domain <span className="text-muted-foreground">(override, optional)</span>
              </label>
              <input
                type="text"
                value={domain}
                disabled={!domainUsed}
                onChange={(e) => setDomain(e.target.value)}
                placeholder={`my-app.${domainZone}`}
                className={`${inputClass} ${
                  !domainUsed ? "cursor-not-allowed opacity-50" : ""
                }`}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">
                Container Port
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                disabled={!portUsed}
                onChange={(e) => setPort(Number(e.target.value) || 0)}
                className={`${inputClass} ${
                  !portUsed ? "cursor-not-allowed opacity-50" : ""
                }`}
              />
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Zone — pick the Route53 zone. Default host is{" "}
              <code className="rounded bg-muted px-1 font-mono">&lt;slug&gt;.{domainZone}</code>{" "}
              (staging adds <code className="rounded bg-muted px-1 font-mono">-staging</code>{" "}
              to the leftmost label). external-dns in kl-1 creates the A record automatically.
              Override — set if you need a non-default hostname (e.g. apex, multi-label).
              {" "}Port —{" "}
              {portUsed
                ? "defaults from Role (API 8000, UI 3000, Streamlit 8501); override anytime."
                : `not used for ${role === "Worker" ? "Worker (no service)" : `${workloadKind} (runs to completion / no exposed port)`}.`}
            </p>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-medium">Team</label>
          <div className="flex flex-wrap gap-2">
            {TEAMS.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => setTeam(t.value)}
                className={`${pillBase} ${
                  team === t.value ? pillActive : pillIdle
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Manifests will land in{" "}
            <code className="rounded bg-muted px-1 font-mono">
              {TEAMS.find((t) => t.value === team)?.hint}
            </code>
            . Backend/Frontend land flat under the cluster; DC/ML go under{" "}
            <code className="rounded bg-muted px-1 font-mono">data-collection/</code>.
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium">
            Deployment Type
          </label>
          <div className="flex flex-wrap gap-2">
            {availableKinds.map((kind) => (
              <button
                key={kind.value}
                type="button"
                onClick={() => setWorkloadKind(kind.value)}
                className={`${pillBase} ${
                  workloadKind === kind.value ? pillActive : pillIdle
                }`}
              >
                {kind.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {isFrontend && "Locked to Deploy because Team = Frontend. "}
            {isDcMl && "Locked to ScaledJob because Team = DC/ML. "}
            {KIND_DESCRIPTIONS[workloadKind]}
          </p>
        </div>

        {roleRowVisible && (
          <div>
            <label className="mb-1.5 block text-sm font-medium">Role</label>
            <div className="flex flex-wrap gap-2">
              {availableRoles.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  disabled={isFrontend}
                  onClick={() => setRole(r.value)}
                  className={`${pillBase} ${
                    role === r.value ? pillActive : pillIdle
                  } ${isFrontend ? "cursor-not-allowed opacity-60" : ""}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            {role === "API" && !isFrontend && (
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={withWorker}
                  onChange={(e) => setWithWorker(e.target.checked)}
                  className="h-4 w-4 rounded border-border"
                />
                <span>
                  Also ships a worker{" "}
                  <span className="text-xs text-muted-foreground">
                    — adds a second pod from{" "}
                    <code className="rounded bg-muted px-1 font-mono">devops/Dockerfile.worker</code>{" "}
                    alongside the API.
                  </span>
                </span>
              </label>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {isFrontend
                ? "Locked to UI because Team = Frontend. "
                : ""}
              {ROLE_DESCRIPTIONS[role]}
            </p>
          </div>
        )}
        </div>

        <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">Cluster</label>
          <div className="flex flex-wrap gap-2">
            {CLUSTERS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCluster(c)}
                className={`${pillBase} font-mono ${
                  cluster === c ? pillActive : pillIdle
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium">
            Environments
          </label>
          <div className="flex flex-wrap gap-2">
            {ENVIRONMENTS.map((env) => {
              const active = environments.includes(env.value);
              return (
                <button
                  key={env.value}
                  type="button"
                  onClick={() => toggleEnv(env.value)}
                  className={`${pillBase} ${active ? pillActive : pillIdle}`}
                >
                  {env.label}
                  <span className="ml-2 rounded bg-muted px-1 font-mono text-xs">
                    {env.tag}
                  </span>
                </button>
              );
            })}
          </div>
          {envsDisabled && (
            <p className="mt-1 text-xs text-red-500">
              Pick at least one environment.
            </p>
          )}
        </div>

        <div>
          {isFrontend && (
            <label className="mb-2 flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={showFrontendEnv}
                onChange={(e) => {
                  setShowFrontendEnv(e.target.checked);
                  if (!e.target.checked) {
                    setEnvVarsStaging("");
                    setEnvVarsProduction("");
                  }
                }}
                className="h-4 w-4 rounded border-border"
              />
              This Frontend app needs runtime env vars
            </label>
          )}
          {envVisible && (
            <div className="space-y-3">
              {stagingPicked && (
                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    Env vars — Staging{" "}
                    {envRequired ? (
                      <span className="text-red-500">*</span>
                    ) : (
                      <span className="text-muted-foreground">(optional)</span>
                    )}
                  </label>
                  <textarea
                    value={envVarsStaging}
                    onChange={(e) => setEnvVarsStaging(e.target.value)}
                    placeholder={"LOG_LEVEL=debug\nAPP_TIMEOUT=30\nFEATURE_FLAG_X=true"}
                    rows={4}
                    required={envRequired && stagingPicked}
                    className={`${inputClass} font-mono text-xs`}
                  />
                </div>
              )}
              {productionPicked && (
                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    Env vars — Production{" "}
                    {envRequired ? (
                      <span className="text-red-500">*</span>
                    ) : (
                      <span className="text-muted-foreground">(optional)</span>
                    )}
                  </label>
                  <textarea
                    value={envVarsProduction}
                    onChange={(e) => setEnvVarsProduction(e.target.value)}
                    placeholder={"LOG_LEVEL=info\nAPP_TIMEOUT=30\nFEATURE_FLAG_X=true"}
                    rows={4}
                    required={envRequired && productionPicked}
                    className={`${inputClass} font-mono text-xs`}
                  />
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                One <code className="rounded bg-muted px-1 font-mono">KEY=VALUE</code> per line — written into each env&apos;s{" "}
                <code className="rounded bg-muted px-1 font-mono">config.properties</code>.{" "}
                {envRequired
                  ? `Required for ${team} — API/Worker pods need env at start-up.`
                  : "Optional for Frontend — only fill if your Next.js server-side routes need runtime vars."}{" "}
                Do <strong>not</strong> paste secrets here; create a cluster Secret and reference it in the manifest.
              </p>
            </div>
          )}
        </div>
        </div>
      </div>


      {!isDeployment && !isMultiWorker && (
        <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            <p className="font-medium">
              {workloadKind} manifests are not auto-generated yet.
            </p>
            <p className="mt-1 text-xs">
              The Jenkins pipeline only renders Deployment today. Request will
              be recorded but manifests must be hand-written — see{" "}
              <code className="rounded bg-amber-100 px-1 font-mono dark:bg-amber-900/40">
                devops-tools/jenkins/schema.md
              </code>
              .
            </p>
          </div>
        </div>
      )}

      {isMultiWorker && (
        <div className="flex gap-3 rounded-xl border border-blue-300 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-900/50 dark:bg-blue-900/20 dark:text-blue-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            <p className="font-medium">DC/ML scaledjob — scaffolded from devops/workers.yaml</p>
            <p className="mt-1 text-xs">
              DC/ML scrapers are always multi-worker. Your repo must ship{" "}
              <code className="rounded bg-blue-100 px-1 font-mono dark:bg-blue-900/40">devops/workers.yaml</code>{" "}
              listing each worker (queue name, max replicas, image alias). The bootstrap script reads it to scaffold one ScaledJob child per worker. Domain, port, env-vars, and per-worker overrides all come from that file — this form just records team + cluster + envs.
            </p>
          </div>
        </div>
      )}

      <button
        type="submit"
        disabled={loading || envsDisabled}
        className="inline-flex items-center gap-2 rounded-xl bg-[#1a1a1a] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#2d1b0e] disabled:opacity-50 dark:bg-[#164e63] dark:hover:bg-[#0c2d3f]"
      >
        <Rocket className="h-4 w-4" />
        {loading ? "Submitting..." : "Submit"}
      </button>
    </form>
  );
}
