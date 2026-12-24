"use client";

import { useQuery } from "@tanstack/react-query";
import { landingContainer, pageTitle, pill } from "../landing/styles";
import { fliqApi } from "../lib/fliq-api";

type DayStatus = "operational" | "degraded" | "outage" | "no_data";
type ComponentState = "healthy" | "degraded" | "down" | "unknown";

type StatusDay = {
  date: string;
  status: DayStatus;
  checks: number;
  uptime_percent: number | null;
};

type StatusComponent = {
  id: string;
  name: string;
  kind: "service" | "provider";
  state: ComponentState;
  days: StatusDay[];
};

type StatusIncident = {
  incident_id: string;
  component: string;
  title: string;
  impact: "degraded" | "outage";
  state: "open" | "resolved";
  summary: string;
  started_at: string;
  resolved_at: string | null;
};

type StatusReport = {
  updated_at: string;
  components: StatusComponent[];
  incidents: StatusIncident[];
};

const dayStyles: Record<DayStatus, { bar: string; label: string }> = {
  operational: { bar: "bg-[#1f9d55]", label: "Operational" },
  degraded: { bar: "bg-[#f0a817]", label: "Degraded" },
  outage: { bar: "bg-[#d93a3a]", label: "Outage" },
  no_data: { bar: "bg-[#e6e6ec]", label: "No data" },
};

const stateStyles: Record<ComponentState, { panel: string; dot: string; label: string }> = {
  healthy: { panel: "bg-[#d9f3e2]", dot: "bg-[#1f9d55]", label: "Operational" },
  degraded: { panel: "bg-[#fdecc4]", dot: "bg-[#c98500]", label: "Degraded" },
  down: { panel: "bg-[#fbdada]", dot: "bg-[#d93a3a]", label: "Down" },
  unknown: { panel: "bg-[#f5f5f8]", dot: "bg-[#8a8a96]", label: "Unknown" },
};

const headlines: Record<ComponentState, string> = {
  healthy: "All systems operational",
  degraded: "Some systems degraded",
  down: "System outage detected",
  unknown: "System status unknown",
};

function getOverallState(components: StatusComponent[]): ComponentState {
  if (components.length === 0) return "unknown";

  const services = components.filter((item) => item.kind === "service");
  const providers = components.filter((item) => item.kind === "provider");

  if (services.some((item) => item.state === "down")) return "down";

  if (providers.length > 0 && providers.every((item) => item.state === "down")) {
    return "down";
  }

  if (services.some((item) => item.state === "degraded")) return "degraded";

  if (providers.some((item) => item.state === "degraded" || item.state === "down")) {
    return "degraded";
  }

  if (components.some((item) => item.state === "unknown")) return "unknown";

  return "healthy";
}

function formatCheckedAt(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Africa/Lagos",
  }).format(new Date(value));
}

function formatIncidentDate(value: string) {
  const date = new Date(value);
  const now = new Date();

  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (sameDay) {
    return `Today ${new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Africa/Lagos",
    }).format(date)}`;
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  }).format(date);
}

function HistoryBars({ days }: { days: StatusDay[] }) {
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  if (ordered.length === 0) return <p className="text-[15px] text-ink-soft">No history yet</p>;

  return (
    <div
      role="img"
      aria-label={`${ordered.length} days of uptime history`}
      className="flex h-10 gap-px sm:gap-0.5"
    >
      {ordered.map((day) => (
        <span
          key={day.date}
          title={`${day.date}: ${dayStyles[day.status].label}${
            day.uptime_percent === null ? "" : ` · ${day.uptime_percent.toFixed(2)}% uptime`
          } · ${day.checks} checks`}
          className={`min-w-0 flex-1 rounded-[3px] transition-transform hover:scale-y-115 motion-reduce:transition-none ${dayStyles[day.status].bar}`}
        />
      ))}
    </div>
  );
}

function ComponentRow({ component }: { component: StatusComponent }) {
  const { dot, label } = stateStyles[component.state];

  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-8 gap-y-3 border-t border-black/[0.08] py-5 md:grid-cols-[200px_1fr_120px]">
      <h3 className="text-[17px] font-medium tracking-[-0.02em]">{component.name}</h3>
      <div className="order-last col-span-2 md:order-none md:col-span-1">
        <HistoryBars days={component.days} />
      </div>
      <p className="flex items-center gap-2 text-[15px] md:justify-end">
        <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} />
        {label}
      </p>
    </li>
  );
}

function ComponentGroup({ title, components }: { title: string; components: StatusComponent[] }) {
  return (
    <section>
      <h2 className="mb-5 text-[24px] font-medium tracking-[-0.035em]">{title}</h2>
      {components.length > 0 ? (
        <ul className="border-b border-black/[0.08]">
          {components.map((component) => (
            <ComponentRow key={component.id} component={component} />
          ))}
        </ul>
      ) : (
        <p className="text-[15px] text-ink-soft">Nothing to show right now.</p>
      )}
    </section>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-soft">
      {Object.values(dayStyles).map(({ bar, label }) => (
        <li key={label} className="flex items-center gap-2">
          <span aria-hidden="true" className={`h-3.5 w-1.5 rounded-[3px] ${bar}`} />
          {label}
        </li>
      ))}
    </ul>
  );
}

function Incidents({ incidents }: { incidents: StatusIncident[] }) {
  const newestFirst = [...incidents].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));

  return (
    <section className="grid gap-6 lg:grid-cols-[1fr_2fr] lg:gap-16">
      <h2 className="text-[24px] font-medium tracking-[-0.035em]">Incidents</h2>
      {newestFirst.length > 0 ? (
        <ul className="border-b border-black/[0.08]">
          {newestFirst.map((incident) => (
            <li
              key={incident.incident_id}
              className="grid gap-x-8 gap-y-1 border-t border-black/[0.08] py-5 text-[15px] sm:grid-cols-[110px_1fr_auto]"
            >
              <p className="text-ink-soft">{formatIncidentDate(incident.started_at)}</p>
              <div>
                <h3 className="font-medium">{incident.title}</h3>
                <p className="mt-0.5 text-ink-soft">{incident.summary}</p>
              </div>
              <p className={incident.state === "open" ? "text-[#7a5200]" : "text-[#0f6b35]"}>
                {incident.state === "open" ? "Monitoring" : "Resolved"}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[15px] text-ink-soft">No incidents reported.</p>
      )}
    </section>
  );
}

function overallSummary(components: StatusComponent[], overall: ComponentState) {
  const isDegraded = (item: StatusComponent) => item.state === "degraded" || item.state === "down";
  const services = components.some((item) => item.kind === "service" && isDegraded(item));
  const providers = components.some((item) => item.kind === "provider" && isDegraded(item));

  if (overall === "healthy") return "All services and providers are operating normally";
  if (overall === "down") return "One or more systems are currently unavailable";
  if (overall === "unknown") return "System health information is unavailable";
  if (services && providers) return "Some fliq services and payout providers are degraded";
  return services
    ? "Some fliq services are experiencing degraded performance"
    : "One or more payout providers are degraded";
}

export function StatusPageClient() {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["public-status"],
    queryFn: () => fliqApi<StatusReport>("status"),
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  const components = data?.components ?? [];
  const overall = getOverallState(components);
  const headline = data
    ? headlines[overall]
    : isPending
      ? "Checking system status"
      : "Unable to check system status";
  const detail = data
    ? `${overallSummary(components, overall)}. Checked ${formatCheckedAt(data.updated_at)} WAT.`
    : isPending
      ? "Connecting to fliq monitoring…"
      : error?.message;

  return (
    <div className={`${landingContainer} pt-24 pb-28`}>
      <section
        aria-live="polite"
        className={`flex min-h-[300px] flex-col justify-between gap-12 rounded-[32px] p-7 transition-colors sm:min-h-[380px] sm:rounded-[44px] sm:p-12 ${stateStyles[overall].panel}`}
      >
        <span aria-hidden="true" className={`size-5 rounded-full ${stateStyles[overall].dot}`} />
        <div>
          <h1 className={`${pageTitle} max-w-[860px]`}>{headline}</h1>
          <p className="mt-5 text-[17px] leading-[1.55] tracking-[-0.01em]">{detail}</p>
          {isError && (
            <button
              type="button"
              onClick={() => refetch()}
              className={`${pill.primary} mt-6 h-12 px-6 text-[15px]`}
            >
              Try again
            </button>
          )}
        </div>
      </section>

      {data && (
        <div className="mt-20 space-y-20">
          <ComponentGroup title="fliq" components={components.filter((item) => item.kind === "service")} />
          <ComponentGroup
            title="Payout providers"
            components={components.filter((item) => item.kind === "provider")}
          />
          <Legend />
          <Incidents incidents={data.incidents ?? []} />
        </div>
      )}
    </div>
  );
}
