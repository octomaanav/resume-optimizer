"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Briefcase, Plus } from "lucide-react";

import { formatDay, formatListTimestamp } from "../lib/format-date";
import type { ApplicationDoc, ApplicationStatus } from "../lib/document-schemas";
import { useHydratedApplications } from "../lib/use-hydrated-storage";
import { Badge, EmptyState, PageHeader, SegmentedControl, buttonPrimary, buttonSecondary } from "../components/ui";

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

const STATUS_BADGE_VARIANT: Record<
  ApplicationStatus,
  "default" | "accent" | "success" | "muted" | "outline" | "teal" | "violet" | "coral"
> = {
  saved: "muted",
  applied: "teal",
  interviewing: "violet",
  offer: "coral",
  rejected: "outline",
  withdrawn: "outline",
};

type SortKey = "company" | "role" | "status" | "appliedDate" | "updatedAt";

function sortValue(doc: ApplicationDoc, key: SortKey): string | number {
  switch (key) {
    case "company":
      return doc.company.toLowerCase();
    case "role":
      return doc.role.toLowerCase();
    case "status":
      return doc.status;
    case "appliedDate":
      return doc.appliedDate ?? 0;
    case "updatedAt":
      return doc.updatedAt;
  }
}

export default function ApplicationsPage() {
  const [docs, , ready] = useHydratedApplications();
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | "all">("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({
    key: "updatedAt",
    dir: -1,
  });

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: docs.length };
    for (const d of docs) map[d.status] = (map[d.status] ?? 0) + 1;
    return map;
  }, [docs]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = docs.filter((d) => {
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      if (!q) return true;
      return d.company.toLowerCase().includes(q) || d.role.toLowerCase().includes(q);
    });
    return [...filtered].sort((a, b) => {
      const av = sortValue(a, sort.key);
      const bv = sortValue(b, sort.key);
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return cmp * sort.dir;
    });
  }, [docs, statusFilter, query, sort]);

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 1 ? -1 : 1 } : { key, dir: 1 },
    );
  }

  function sortIndicator(key: SortKey) {
    if (sort.key !== key) return null;
    return <span className="ml-1 text-faint">{sort.dir === 1 ? "↑" : "↓"}</span>;
  }

  if (!ready) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted">
        <div className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        Loading…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Pipeline"
        title="Applications"
        description="Every job you're tracking, from saved to offer. The Chrome extension logs entries here automatically when it autofills a real application."
        actions={
          <>
          <Link href="/jobs" className={buttonSecondary}>Find jobs</Link>
          <Link href="/applications/new" className={buttonPrimary}>
            <Plus size={14} />
            New application
          </Link>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "all", label: "All", badge: <Badge size="xs">{counts.all ?? 0}</Badge> },
            ...(Object.keys(STATUS_LABELS) as ApplicationStatus[]).map((s) => ({
              value: s,
              label: STATUS_LABELS[s],
              badge: <Badge size="xs">{counts[s] ?? 0}</Badge>,
            })),
          ]}
        />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search company or role…"
          className="w-full max-w-xs rounded-md border border-border bg-surface-raised px-3 py-2 text-sm outline-none placeholder:text-faint sm:w-64"
        />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<Briefcase size={18} />}
          title={
            docs.length === 0
              ? "No applications tracked yet"
              : "No applications match this filter"
          }
          description={
            docs.length === 0
              ? "Log one manually, or run the Chrome extension's autofill on a real job application — it creates an entry here for you."
              : "Try a different status or search term."
          }
          action={docs.length === 0 ? { href: "/applications/new", label: "New application" } : undefined}
        />
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-left text-sm sm:min-w-[640px]">
            <thead className="border-b border-border bg-surface-sunken text-xs text-muted">
              <tr>
                {([
                  ["company", "Company"],
                  ["role", "Role"],
                  ["status", "Status"],
                  ["appliedDate", "Applied"],
                  ["updatedAt", "Last updated"],
                ] as Array<[SortKey, string]>).map(([key, label]) => (
                  // Phones show company, role and status; the dates and source need the width.
                  <th key={key} className={`px-4 py-2.5 font-medium ${key === "appliedDate" || key === "updatedAt" ? "hidden sm:table-cell" : ""}`}>
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      {label}
                      {sortIndicator(key)}
                    </button>
                  </th>
                ))}
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((doc) => (
                <tr
                  key={doc.id}
                  className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-sunken"
                >
                  <td className="px-0 py-0">
                    <Link
                      href={`/applications/${doc.id}`}
                      className="flex min-w-0 flex-col px-4 py-3"
                    >
                      <span className="truncate font-medium">
                        {doc.company || <span className="text-faint">Untitled company</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/applications/${doc.id}`} className="block truncate">
                      {doc.role || <span className="text-faint">—</span>}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/applications/${doc.id}`} className="block">
                      <Badge variant={STATUS_BADGE_VARIANT[doc.status]}>
                        {STATUS_LABELS[doc.status]}
                      </Badge>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 text-xs text-muted sm:table-cell">
                    <Link href={`/applications/${doc.id}`} className="block">
                      {doc.appliedDate ? formatDay(doc.appliedDate) : "—"}
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 text-xs text-muted sm:table-cell">
                    <Link href={`/applications/${doc.id}`} className="block">
                      {formatListTimestamp(doc.updatedAt)}
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    <Link href={`/applications/${doc.id}`} className="block">
                      {doc.source === "extension" ? (
                        <Badge variant="outline" size="xs">ext</Badge>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
