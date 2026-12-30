"use client";
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '../lib/workspace-context';
import { appendApplicationEvent, createApplicationDraft, createResumeDraft } from '../lib/document-schemas';
import { boundJobCache, canonicalJobKey, DiscoverySchema, jobMatchesFilters, matchJob, reconcileJobs, sourceKey, type DiscoveredJob, type JobSource } from '../lib/job-discovery';
import { Field, PageHeader, buttonPrimary, buttonSecondary, inputClass } from '../components/ui';
import { formatListTimestamp } from "@/app/lib/format-date";
export default function JobsPage() {
    const { workspace, profile, ready, patchWorkspace } = useWorkspace();
    const router = useRouter();
    const discovery = workspace.settings.jobDiscovery;
    const [now, setNow] = useState(0);
    useEffect(() => { const tick = () => setNow(Date.now()); tick(); const timer = setInterval(tick, 60000); return () => clearInterval(timer); }, []);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [sourcesDraft, setSourcesDraft] = useState<string | null>(null);
    const [confirm, setConfirm] = useState(false);
    const [roleDraft, setRoleDraft] = useState<string | null>(null);
    const [locationDraft, setLocationDraft] = useState<string | null>(null);
    const [remoteDraft, setRemoteDraft] = useState<boolean | null>(null);
    const rows = useMemo(() => discovery.jobs.filter(j => j.state === 'current' && now - j.checkedAt < 24 * 60 * 60 * 1000 && !discovery.skipped.includes(j.id) &&
        jobMatchesFilters(j, discovery) &&
        !workspace.applications.some(a => a.status !== 'saved' && canonicalJobKey(a.jobUrl ?? '') === canonicalJobKey(j.url)))
        .map(job => ({ job, ...matchJob(job, profile) })).sort((a, b) => b.score - a.score || a.job.title.localeCompare(b.job.title)), [discovery, profile, workspace.applications, now]);
    const current = rows[0];
    const tracked = current ? workspace.applications.find(a => canonicalJobKey(a.jobUrl ?? '') === canonicalJobKey(current.job.url)) : undefined;
    async function run(task: () => Promise<void>) { setBusy(true); setError(''); try {
        await task();
    }
    catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    }
    finally {
        setBusy(false);
    } }
    async function change(patch: Partial<typeof discovery>) { await patchWorkspace({ settings: { jobDiscovery: { ...discovery, ...patch } } }); setConfirm(false); }
    async function refresh() {
        const lines = (sourcesDraft ?? discovery.sources.map(s => `${s.provider}:${s.board}:${s.company}`).join('\n')).trim().split('\n');
        const filled = lines.map(line => line.trim()).filter(Boolean);
        const parsed = DiscoverySchema.safeParse({ sources: filled.map(line => { const [provider, board, ...name] = line.split(':'); return { provider, board, company: name.join(':') || board }; }) });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            const index = issue?.path[0] === 'sources' && typeof issue.path[1] === 'number' ? issue.path[1] : -1;
            throw Error(index >= 0
                ? `Line ${index + 1} ("${filled[index]}") isn't a board. Write each one as greenhouse:board:Company or lever:board:Company, for example greenhouse:stripe:Stripe. No URLs.`
                : 'List up to six boards, one per line, as greenhouse:board:Company or lever:board:Company.');
        }
        const sources = parsed.data.sources;
        const response = await fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sources }) });
        const data = await response.json();
        if (!response.ok)
            throw Error(data.error ?? 'Feed request failed');
        const results = data.results as {
            key: string;
            jobs: DiscoveredJob[];
            error: string | null;
        }[];
        const enabled = new Set(sources.map(sourceKey));
        await change({ sources, jobs: boundJobCache(reconcileJobs(discovery.jobs.filter(j => enabled.has(j.sourceKey)), results.flatMap(r => r.jobs), results.filter(r => !r.error).map(r => r.key)).sort((a,b)=>(a.state === 'current'?0:1)-(b.state === 'current'?0:1)||matchJob(b,profile).score-matchJob(a,profile).score)) });
        setSourcesDraft(null);
        setNotice(`${results.filter(r => !r.error).length}/${sources.length} employer feeds verified. ${results.filter(r => r.error).map(r => `${r.key}: ${r.error}`).join(' ')}`);
    }
    async function ensureTracked(job: DiscoveredJob) {
        const existing = workspace.applications.find(a => canonicalJobKey(a.jobUrl ?? '') === canonicalJobKey(job.url));
        if (existing)
            return existing;
        const draft = appendApplicationEvent(createApplicationDraft({ company: job.company, role: job.title, jobUrl: job.url, jd: job.description, jobKey: canonicalJobKey(job.url) }), { type: 'note', note: 'Saved from job discovery. Employer submission requires your action.' });
        await patchWorkspace({ applications: [draft, ...workspace.applications] });
        return draft;
    }
    async function tailor() {
        if (!current)
            return;
        const app = await ensureTracked(current.job);
        if (app.resumeId && workspace.resumes.some(resume => resume.id === app.resumeId)) {
            router.push(`/optimize/resume?baseId=${encodeURIComponent(app.resumeId)}`);
            return;
        }
        const resume = createResumeDraft(`${current.job.company} — ${current.job.title}`);
        resume.jd = current.job.description;
        await patchWorkspace({ resumes: [resume, ...workspace.resumes], applications: [{ ...app, resumeId: resume.id, updatedAt: Date.now() }, ...workspace.applications.filter(a => a.id !== app.id)] });
        router.push(`/optimize/resume?baseId=${encodeURIComponent(resume.id)}&applicationId=${encodeURIComponent(app.id)}`);
    }
    async function applied() {
        if (!current || !confirm)
            return;
        const app = await ensureTracked(current.job);
        const updated = appendApplicationEvent({ ...app, status: 'applied', appliedDate: Date.now() }, { type: 'status_change', note: 'User confirmed submission on the employer website. Saved → Applied.' });
        await patchWorkspace({ applications: [updated, ...workspace.applications.filter(a => a.id !== app.id)] });
        setConfirm(false);
        setNotice('Application recorded. The next matching role is ready.');
    }
    if (!ready)
        return <p role="status">Opening job discovery…</p>;
    return <div className="flex flex-col gap-6">
    <PageHeader eyebrow="Career pipeline" title="Find jobs" description="Review one role at a time. Postings come from the public job boards you list below, ranked by how well they match your profile."/>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-3"><legend className="mb-3 font-semibold">Your job preferences</legend>
      <Field label="Role contains" hint="Comma-separated alternatives; blank means all roles."><input className={inputClass} value={roleDraft ?? discovery.role} onChange={e => setRoleDraft(e.target.value)}/></Field>
      <Field label="Location contains" hint="Comma-separated alternatives; blank means all locations."><input className={inputClass} value={locationDraft ?? discovery.location} onChange={e => setLocationDraft(e.target.value)}/></Field>
      <label className="flex items-center gap-2"><input type="checkbox" checked={remoteDraft ?? discovery.remoteOnly} onChange={e => setRemoteDraft(e.target.checked)}/>Remote locations only</label>
      <button className={buttonSecondary} onClick={() => void run(async () => { await change({role:roleDraft??discovery.role,location:locationDraft??discovery.location,remoteOnly:remoteDraft??discovery.remoteOnly});setRoleDraft(null);setLocationDraft(null);setRemoteDraft(null); })}>Apply filters</button>
    </fieldset>
    <section aria-label="Employer sources"><h2 className="mb-3 font-semibold">Employer sources ({discovery.sources.length})</h2><Field label="Public employer boards" hint="One per line: greenhouse:board:Company or lever:board:Company. Maximum six. No URLs."><textarea aria-label="Public employer boards" rows={5} className={inputClass} disabled={busy} value={sourcesDraft ?? discovery.sources.map((s: JobSource) => `${s.provider}:${s.board}:${s.company}`).join('\n')} onChange={e => setSourcesDraft(e.target.value)}/></Field></section>
    <div className="flex flex-wrap gap-3"><button className={buttonPrimary} disabled={busy} onClick={() => void run(refresh)}>{busy ? 'Working…' : 'Refresh public postings'}</button><button className={buttonSecondary} disabled={busy || !discovery.skipped.length} onClick={() => void run(() => change({ skipped: [] }))}>Restore skipped ({discovery.skipped.length})</button><Link href="/applications" className={buttonSecondary}>Application tracker</Link></div>
    <p className="text-sm text-muted">{rows.length} matching roles · {discovery.jobs.filter(j => j.state === 'closed').length} closed · {discovery.jobs.filter(j => j.state === 'unverified' || now - j.checkedAt >= 86400000).length} unverified or stale. Refresh before applying. Remote labels do not establish location eligibility. Cache holds up to 500 roles within a 4 MB budget, ranked by skill overlap. Descriptions are limited to 8,000 characters; read the employer posting for full requirements.</p>
    {!profile.skills.length && !profile.skillCategories.length && !profile.projects.length && <p>Add skills and projects in your <Link href="/profile" className="underline">Profile</Link> for useful matches.</p>}
    {current ? <article key={current.job.id} className="rounded-lg border border-border p-5 flex flex-col gap-4">
      <p className="eyebrow">Next in your queue · {current.job.company}</p><h2 className="text-xl font-semibold">{current.job.title}</h2><p>{current.job.location || 'Location not provided'}</p>
      <p>Profile skill overlap: {current.score}% · {current.matched.length ? `Matched: ${current.matched.join(', ')}` : 'No exact profile skills found'}. This is keyword overlap, not an eligibility or ATS score.</p>
      <p className="text-sm text-muted">Verified in employer feed: {formatListTimestamp(new Date(current.job.checkedAt).getTime())}</p>
      <details><summary>Read job description</summary><p className="whitespace-pre-wrap mt-3">{current.job.description || 'Read the full posting on the employer website.'}</p></details>
      <div className="flex flex-wrap gap-3"><button disabled={busy} className={buttonSecondary} onClick={() => void run(() => change({ skipped: [...discovery.skipped, current.job.id].slice(-2000) }))}>Skip / next job</button>
        <button disabled={busy} className={buttonSecondary} onClick={() => void run(async () => { await ensureTracked(current.job); setNotice('Saved to your application tracker.'); })}>Save to tracker</button>
        <button disabled={busy} className={buttonPrimary} onClick={() => void run(tailor)}>Tailor resume</button>
        <a href={current.job.url} target="_blank" rel="noopener noreferrer" className={buttonSecondary} onClick={() => void run(async () => { await ensureTracked(current.job); setNotice('Use the Tailr Chrome extension on the employer page to autofill. Review and submit there, then confirm here.'); })}>Open employer / autofill</a>
        {tracked && <Link href={`/applications/${tracked.id}`} className={buttonSecondary}>View timeline</Link>}
      </div>
      <p className="text-sm text-muted">Open the employer page and use the Tailr Chrome extension’s Connect &amp; Sync, then Autofill. Review every answer. Tailr never submits applications from this queue.</p>
      <label className="flex gap-2 items-center"><input type="checkbox" checked={confirm} disabled={busy} onChange={e => setConfirm(e.target.checked)}/>I submitted this application on the employer website</label>
      <button disabled={busy || !confirm} className={buttonPrimary} onClick={() => void run(applied)}>Confirm applied &amp; next</button>
    </article> : <div className="rounded-lg border border-border p-6"><h2 className="font-semibold">No current roles in this queue</h2><p>Refresh postings, broaden your filters, or restore skipped jobs. Closed and unverified roles are excluded.</p></div>}
    {discovery.jobs.some(j => j.state !== 'current') && <details><summary>Closed and unverified postings</summary><ul>{discovery.jobs.filter(j => j.state !== 'current').map(j => <li key={j.id}>{j.company} — {j.title} · {j.state}</li>)}</ul></details>}
  </div>;
}
