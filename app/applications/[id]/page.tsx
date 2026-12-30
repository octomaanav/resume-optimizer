"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

import { formatDay, formatListTimestamp } from "../../lib/format-date";
import type {
  ApplicationDoc,
  ApplicationEvent,
  ApplicationStatus,
} from "../../lib/document-schemas";
import { appendApplicationEvent, removeApplicationEvent, webUrl } from "../../lib/document-schemas";
import {
  useHydratedApplications,
  useHydratedCoverLetters,
  useHydratedResumes,
} from "../../lib/use-hydrated-storage";
import {
  Badge,
  Field,
  SegmentedControl,
  buttonDanger,
  buttonGhost,
  buttonPrimary,
  buttonSecondary,
  inputClass,
} from "../../components/ui";

const STATUS_OPTIONS: Array<{ value: ApplicationStatus; label: string }> = [
  { value: "saved", label: "Saved" },
  { value: "applied", label: "Applied" },
  { value: "interviewing", label: "Interviewing" },
  { value: "offer", label: "Offer" },
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
];

const EVENT_TYPE_OPTIONS: Array<{ value: ApplicationEvent["type"]; label: string }> = [
  { value: "note", label: "Note" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
];

const EVENT_LABELS: Record<string, string> = {
  status_change: "Status",
  note: "Note",
  interview: "Interview",
  offer: "Offer",
  autofill: "Autofilled",
};

function toDateInputValue(ms?: number): string {
  if (!ms) return "";
  return new Date(ms).toISOString().slice(0, 10);
}

function fromDateInputValue(value: string): number | undefined {
  if (!value) return undefined;
  const ms = new Date(`${value}T00:00:00Z`).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

export default function ApplicationDetailPage() {
  const params = useParams();
  const id = String(params.id);
  const router = useRouter();

  const [docs, setDocs, ready, persistApplications] = useHydratedApplications();
  const [resumes, , resumesReady] = useHydratedResumes();
  const [coverLetters, , lettersReady] = useHydratedCoverLetters();

  const doc = useMemo(() => docs.find((d) => d.id === id) ?? null, [docs, id]);

  const [newEventType, setNewEventType] = useState<ApplicationEvent["type"]>("note");
  const [newEventNote, setNewEventNote] = useState("");
  const [newOfferAmount, setNewOfferAmount] = useState("");
  const [newOfferDeadline, setNewOfferDeadline] = useState("");

  const [saveError, setSaveError] = useState<string | null>(null);
  // Typing in a field saves once the user pauses, not on every key press.
  const pendingSave = useRef<{ timer: ReturnType<typeof setTimeout>; next: ApplicationDoc[] } | null>(null);

  function save(next: ApplicationDoc[]) {
    persistApplications(next).then(
      () => setSaveError(null),
      (e) => setSaveError(e instanceof Error ? e.message : "Couldn't save your changes. Check your connection and try again."),
    );
  }

  function flushPendingSave() {
    const pending = pendingSave.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingSave.current = null;
    save(pending.next);
  }

  // Leaving the page saves whatever was still waiting.
  useEffect(() => () => {
    const pending = pendingSave.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingSave.current = null;
    void persistApplications(pending.next);
  }, [persistApplications]);

  function persist(nextDoc: ApplicationDoc, { debounce = false } = {}) {
    const next = docs.map((d) => (d.id === nextDoc.id ? nextDoc : d));
    setDocs(next);
    if (pendingSave.current) clearTimeout(pendingSave.current.timer);
    pendingSave.current = null;
    if (debounce) {
      pendingSave.current = { next, timer: setTimeout(flushPendingSave, 700) };
      return;
    }
    save(next);
  }

  function updateField<K extends keyof ApplicationDoc>(key: K, value: ApplicationDoc[K]) {
    if (!doc) return;
    // Runs from an input's change event, never during render.
    // eslint-disable-next-line react-hooks/purity
    persist({ ...doc, [key]: value, updatedAt: Date.now() }, { debounce: typeof value === "string" || value === undefined });
  }

  function changeStatus(status: ApplicationStatus) {
    if (!doc || doc.status === status) return;
    const wasSaved = doc.status === "saved";
    let next = appendApplicationEvent(
      { ...doc, status },
      {
        type: "status_change",
        note: `Status changed from ${STATUS_OPTIONS.find((s) => s.value === doc.status)?.label} to ${STATUS_OPTIONS.find((s) => s.value === status)?.label}.`,
      },
    );
    if (wasSaved && !next.appliedDate) {
      // Runs from a click, never during render.
      // eslint-disable-next-line react-hooks/purity
      next = { ...next, appliedDate: Date.now() };
    }
    persist(next);
  }

  function addEvent() {
    if (!doc) return;
    const note = newEventNote.trim();
    if (!note) return;
    // An interview or offer moves the application forward, never back.
    const order: ApplicationStatus[] = ["saved", "applied", "interviewing", "offer"];
    const implied: ApplicationStatus | null = newEventType === "offer" ? "offer" : newEventType === "interview" ? "interviewing" : null;
    const advance = implied && order.includes(doc.status) && order.indexOf(implied) > order.indexOf(doc.status);
    const next = appendApplicationEvent(advance ? { ...doc, status: implied } : doc, {
      type: newEventType,
      note,
      offerAmount: newEventType === "offer" ? newOfferAmount.trim() || undefined : undefined,
      offerDeadline: newEventType === "offer" ? fromDateInputValue(newOfferDeadline) : undefined,
    });
    persist(next);
    setNewEventNote("");
    setNewOfferAmount("");
    setNewOfferDeadline("");
    setNewEventType("note");
  }

  function deleteEvent(eventId: string) {
    if (!doc) return;
    if (!window.confirm("Delete this update? This cannot be undone.")) return;
    persist(removeApplicationEvent(doc, eventId));
  }

  function deleteApplication() {
    if (!doc) return;
    if (!window.confirm(`Delete this application and its timeline? This cannot be undone.`)) return;
    if (pendingSave.current) clearTimeout(pendingSave.current.timer);
    pendingSave.current = null;
    const next = docs.filter((d) => d.id !== doc.id);
    setDocs(next);
    void persistApplications(next);
    router.push("/applications");
  }

  if (!ready || !resumesReady || !lettersReady) {
    return <p className="text-sm text-muted">Loading…</p>;
  }

  if (!doc) {
    return (
      <div className="text-sm text-muted">
        Application not found.{" "}
        <Link href="/applications" className="underline">
          Back to Applications
        </Link>
      </div>
    );
  }

  const sortedEvents = [...doc.events].sort((a, b) => b.date - a.date);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {doc.company || "Untitled company"}
            {doc.role ? <span className="text-muted"> — {doc.role}</span> : null}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {doc.source === "extension"
              ? "Logged automatically from the Chrome extension."
              : "Added manually."}
          </p>
        </div>
        <button type="button" onClick={deleteApplication} className={buttonDanger}>
          <Trash2 size={13} />
          Delete application
        </button>
      </div>
      {saveError ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          {saveError}
        </p>
      ) : null}

      <div>
        <span className="mb-1.5 block text-xs font-medium text-muted">Status</span>
        <SegmentedControl
          value={doc.status}
          onChange={changeStatus}
          options={STATUS_OPTIONS}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company">
          <input
            value={doc.company}
            onChange={(e) => updateField("company", e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="Role">
          <input
            value={doc.role}
            onChange={(e) => updateField("role", e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="Job URL">
          <div className="flex items-center gap-2">
            <input
              value={doc.jobUrl ?? ""}
              onChange={(e) => updateField("jobUrl", e.target.value || undefined)}
              className={`${inputClass} min-w-0 flex-1`}
              placeholder="https://…"
              aria-invalid={Boolean(doc.jobUrl?.trim()) && !webUrl(doc.jobUrl)}
            />
            {webUrl(doc.jobUrl) ? (
              <a href={webUrl(doc.jobUrl)!} target="_blank" rel="noopener noreferrer" className={`${buttonSecondary} shrink-0`}>
                Open posting
              </a>
            ) : null}
          </div>
          {doc.jobUrl?.trim() && !webUrl(doc.jobUrl) ? (
            <span className="text-xs text-danger">This doesn&apos;t look like a web address.</span>
          ) : null}
        </Field>
        <Field label="Applied on">
          <input
            type="date"
            value={toDateInputValue(doc.appliedDate)}
            onChange={(e) => updateField("appliedDate", fromDateInputValue(e.target.value))}
            className={inputClass}
          />
        </Field>
        <Field label="Resume used">
          <select
            value={doc.resumeId ?? ""}
            onChange={(e) => updateField("resumeId", e.target.value || undefined)}
            className={inputClass}
          >
            <option value="">None linked</option>
            {resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cover letter used">
          <select
            value={doc.coverLetterId ?? ""}
            onChange={(e) => updateField("coverLetterId", e.target.value || undefined)}
            className={inputClass}
          >
            <option value="">None linked</option>
            {coverLetters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field label="Job description" hint="Optional.">
        <textarea
          value={doc.jd ?? ""}
          onChange={(e) => updateField("jd", e.target.value || undefined)}
          rows={6}
          className={inputClass}
          placeholder="Paste the JD…"
        />
      </Field>

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">Timeline</h2>

        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Update type"
              value={newEventType}
              onChange={(e) => setNewEventType(e.target.value as ApplicationEvent["type"])}
              className={`${inputClass} w-auto`}
            >
              {EVENT_TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            {newEventType === "offer" ? (
              <>
                <input
                  value={newOfferAmount}
                  onChange={(e) => setNewOfferAmount(e.target.value)}
                  placeholder="e.g. $120k base + equity"
                  className={`${inputClass} w-auto flex-1 min-w-[160px]`}
                />
                <input
                  type="date"
                  value={newOfferDeadline}
                  onChange={(e) => setNewOfferDeadline(e.target.value)}
                  className={`${inputClass} w-auto`}
                  title="Decision deadline"
                />
              </>
            ) : null}
          </div>
          <textarea
            value={newEventNote}
            onChange={(e) => setNewEventNote(e.target.value)}
            rows={2}
            placeholder="What happened?"
            className={inputClass}
          />
          <div className="flex justify-end">
            <button type="button" onClick={addEvent} className={buttonPrimary}>
              Add update
            </button>
          </div>
        </div>

        {sortedEvents.length === 0 ? (
          <p className="text-sm text-muted">No updates yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sortedEvents.map((event) => (
              <li
                key={event.id}
                className="flex items-start gap-3 rounded-md border border-border bg-surface-raised px-3 py-2.5"
              >
                <Badge
                  variant={
                    event.type === "offer"
                      ? "coral"
                      : event.type === "interview"
                        ? "violet"
                        : event.type === "autofill"
                          ? "teal"
                          : event.type === "status_change"
                            ? "accent"
                            : "default"
                  }
                  className="mt-0.5 shrink-0"
                >
                  {EVENT_LABELS[event.type] ?? event.type}
                </Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{event.note}</p>
                  {event.type === "offer" && (event.offerAmount || event.offerDeadline) ? (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {event.offerAmount ? <Badge size="xs">{event.offerAmount}</Badge> : null}
                      {event.offerDeadline ? (
                        <Badge size="xs">Decide by {formatDay(event.offerDeadline)}</Badge>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="mt-1 text-[11px] text-faint">
                    {formatListTimestamp(event.date)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => deleteEvent(event.id)}
                  className={buttonGhost}
                  aria-label="Delete update"
                >
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-sm text-muted">
        <Link href="/applications" className="underline">
          ← All applications
        </Link>
      </p>
    </div>
  );
}
