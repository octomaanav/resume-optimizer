import { z } from 'zod';
import type { Profile } from './profile-model';
export const JobSourceSchema = z.object({ provider: z.enum(['greenhouse', 'lever']), board: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), company: z.string().trim().min(1).max(100) }).strict();
export type JobSource = z.infer<typeof JobSourceSchema>;
export const DEFAULT_JOB_SOURCES: JobSource[] = [
    { provider: 'greenhouse', board: 'cloudflare', company: 'Cloudflare' },
    { provider: 'greenhouse', board: 'datadog', company: 'Datadog' },
    { provider: 'greenhouse', board: 'mongodb', company: 'MongoDB' },
];
export function safeJobUrl(value: unknown): string {
    try {
        const u = new URL(String(value));
        return u.protocol === 'https:' && (!u.port || u.port === '443') && !u.username && !u.password && (['boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'careers.datadoghq.com', 'www.mongodb.com'].includes(u.hostname)) ? u.href : '';
    }
    catch {
        return '';
    }
}
export const JobSchema = z.object({
    id: z.string().max(200), sourceKey: z.string().max(100), company: z.string().max(100), title: z.string().max(300), location: z.string().max(500),
    url: z.string().refine(v => !!safeJobUrl(v)), description: z.string().max(8000), checkedAt: z.number(), state: z.enum(['current', 'closed', 'unverified']),
});
export type DiscoveredJob = z.infer<typeof JobSchema>;
export const DiscoverySchema = z.object({
    sources: z.array(JobSourceSchema).max(6).default(DEFAULT_JOB_SOURCES), jobs: z.array(JobSchema).max(500).default([]), skipped: z.array(z.string()).max(2000).default([]),
    role: z.string().max(200).default('software'), location: z.string().max(200).default(''), remoteOnly: z.boolean().default(false),
}).default({ sources: DEFAULT_JOB_SOURCES, jobs: [], skipped: [], role: 'software', location: '', remoteOnly: false });
export type Discovery = z.infer<typeof DiscoverySchema>;
export const sourceKey = (s: JobSource) => `${s.provider}:${s.board.toLowerCase()}`;
export function plainJobText(value: unknown): string {
    return String(value ?? '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, x => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }[x] ?? ' ')).replace(/\s+/g, ' ').trim().slice(0, 30000);
}
export function normalizeFeed(source: JobSource, data: unknown, now = Date.now()): DiscoveredJob[] {
    const rows = source.provider === 'greenhouse' ? (data as {
        jobs?: unknown[];
    })?.jobs : data;
    if (!Array.isArray(rows) || rows.length > 2000)
        throw new Error('Invalid or oversized employer feed');
    const result: DiscoveredJob[] = [];
    for (const raw of rows) {
        if (!raw || typeof raw !== 'object')
            continue;
        const r = raw as Record<string, unknown>;
        const categories = r.categories as {
            location?: string;
        } | undefined;
        const url = safeJobUrl(source.provider === 'greenhouse' ? r.absolute_url : r.hostedUrl);
        if (!url || !r.id)
            continue;
        const loc = typeof r.location === 'object' ? (r.location as {
            name?: string;
        })?.name : categories?.location;
        const description = source.provider === 'greenhouse' ? r.content : [r.descriptionPlain, ...(Array.isArray(r.lists) ? r.lists.map((x: {
                text?: string;
                content?: string;
            }) => `${x.text ?? ''} ${x.content ?? ''}`) : [])].join(' ');
        const parsed = JobSchema.safeParse({ id: `${sourceKey(source)}:${r.id}`, sourceKey: sourceKey(source), company: source.company, title: plainJobText(r.title ?? r.text).slice(0, 300), location: plainJobText(loc).slice(0, 500), url, description: plainJobText(description).slice(0,8000), checkedAt: now, state: 'current' });
        if (parsed.success)
            result.push(parsed.data);
    }
    // A partially parsed feed cannot prove that a missing cached posting closed.
    if (result.length !== rows.length) throw new Error('Employer feed contains unsupported or invalid postings');
    return [...new Map(result.map(j => [j.url, j])).values()];
}
export function reconcileJobs(previous: DiscoveredJob[], fresh: DiscoveredJob[], successful: string[], now = Date.now()): DiscoveredJob[] {
    const found = new Map(fresh.map(j => [j.id, j]));
    for (const old of previous)
        if (!found.has(old.id))
            found.set(old.id, { ...old, state: successful.includes(old.sourceKey) ? 'closed' : 'unverified', checkedAt: successful.includes(old.sourceKey) ? now : old.checkedAt });
    return [...found.values()];
}
export function matchJob(job: DiscoveredJob, profile: Profile) {
    const skills = [...new Set([...profile.skills, ...profile.skillCategories.flatMap(c => c.items), ...profile.projects.flatMap(p => p.tech)].map(s => s.trim().toLowerCase()).filter(Boolean))];
    const text = `${job.title} ${job.description}`.toLowerCase();
    const matched = skills.filter(s => new RegExp(`(^|[^a-z0-9])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`, 'i').test(text));
    return { score: skills.length ? Math.round(matched.length / skills.length * 100) : 0, matched };
}
/** Query parameters that name the posting on boards that don't put it in the path. Keep in step with the extension's copies. */
const JOB_KEY_PARAMS = ['gh_jid', 'jk', 'vjk', 'currentJobId', 'jobId', 'job_id', 'jobid', 'reqId'];
export function canonicalJobKey(url: string) { try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const names = /greenhouse\.io$/.test(host) ? [...JOB_KEY_PARAMS, 'token'] : JOB_KEY_PARAMS;
    const ids = names.filter(n => u.searchParams.get(n)).map(n => `${n}=${u.searchParams.get(n)}`);
    return host + u.pathname.replace(/\/(?:application|apply|submission|thanks)(?:\/.*)?$/i, '').replace(/\/+$/, '') + (ids.length ? `?${ids.join('&')}` : '');
}
catch {
    return '';
} }

/** Bound stored public content so encrypted workspace backups remain practical. */
export function boundJobCache(jobs: DiscoveredJob[]): DiscoveredJob[] {
    const result: DiscoveredJob[] = [];
    const seen = new Set<string>();
    let bytes = 0;
    const encoder = new TextEncoder();
    for (const job of jobs) {
        const key = canonicalJobKey(job.url);
        if (seen.has(key)) continue;
        const size = encoder.encode(JSON.stringify(job)).length;
        if (bytes + size > 4_000_000 || result.length === 500) break;
        bytes += size;
        seen.add(key);
        result.push(job);
    }
    return result;
}

export function jobMatchesFilters(job: DiscoveredJob, filters: Pick<Discovery, 'role' | 'location' | 'remoteOnly'>): boolean {
    const contains = (text: string, query: string) => {
        const terms = query.toLowerCase().split(',').map(term => term.trim()).filter(Boolean);
        return terms.length === 0 || terms.some(term => text.toLowerCase().includes(term));
    };
    return contains(job.title, filters.role) && contains(job.location, filters.location) &&
        (!filters.remoteOnly || (/remote/i.test(job.location) && !/non[- ]?remote|not remote/i.test(job.location)));
}
