/**
 * Job search for the find_jobs MCP tool: open roles from companies' public
 * job boards on Greenhouse, Lever and Ashby. These boards publish JSON with
 * no key, so a search is a handful of fetches to fixed hosts; the only thing
 * the caller controls is the board name, which must be a plain slug.
 */
import { MCP_JOB_SEARCH } from "@/app/lib/constants";

export type Ats = "greenhouse" | "lever" | "ashby";
export type Board = { ats: Ats; slug: string };

export type JobListing = {
  title: string;
  company: string;
  location: string;
  remote: boolean;
  url: string;
  applyUrl: string;
  ats: Ats;
  board: string;
  department: string;
  postedAt: string;
  /** Plain-text description, for keyword matching. */
  description: string;
};

const SLUG = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/**
 * "stripe", "greenhouse:stripe", or a board address such as
 * https://boards.greenhouse.io/stripe, https://jobs.lever.co/netflix,
 * https://jobs.ashbyhq.com/openai. A bare name is tried on all three.
 */
export function parseBoards(input: string): Board[] | null {
  const value = input.trim();
  const prefixed = /^(greenhouse|lever|ashby):(.+)$/i.exec(value);
  if (prefixed) {
    const slug = prefixed[2].trim();
    return SLUG.test(slug) ? [{ ats: prefixed[1].toLowerCase() as Ats, slug }] : null;
  }
  if (/^https?:\/\//i.test(value) || /\.(io|co|com)\//i.test(value)) {
    let url: URL;
    try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); } catch { return null; }
    const first = url.pathname.split("/").filter(Boolean)[0] || "";
    const host = url.hostname.toLowerCase();
    const ats: Ats | null = host.endsWith("greenhouse.io") ? "greenhouse" : host.endsWith("lever.co") ? "lever" : host.endsWith("ashbyhq.com") ? "ashby" : null;
    // boards.greenhouse.io/embed/job_board?for=stripe
    const slug = ats === "greenhouse" && first === "embed" ? url.searchParams.get("for") || "" : first;
    return ats && SLUG.test(slug) ? [{ ats, slug }] : null;
  }
  if (!SLUG.test(value)) return null;
  return (["greenhouse", "lever", "ashby"] as const).map((ats) => ({ ats, slug: value }));
}

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/** HTML (possibly entity-escaped, as Greenhouse sends it) to plain text. */
export function htmlToText(html: string) {
  return decodeEntities(decodeEntities(String(html || ""))
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h\d|br|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const titleCase = (slug: string) => slug.replace(/[-_.]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const isRemote = (...parts: string[]) => parts.some((p) => /\bremote\b|anywhere|distributed/i.test(p || ""));

async function getJson(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MCP_JOB_SEARCH.fetchTimeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" }, redirect: "error", cache: "no-store" });
    if (!res.ok || !res.body) return null;
    const declared = Number(res.headers.get("content-length"));
    if (declared > MCP_JOB_SEARCH.maxBoardBytes) { void res.body.cancel(); return null; }
    // Read with a byte cap, so a huge board is dropped before it fills memory.
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MCP_JOB_SEARCH.maxBoardBytes) { void reader.cancel(); return null; }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

async function greenhouse(slug: string): Promise<JobListing[] | null> {
  const [jobs, board] = await Promise.all([
    getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`),
    getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`),
  ]);
  if (!jobs) return null;
  const company = str(obj(board).name) || titleCase(slug);
  return arr(obj(jobs).jobs).map((j) => {
    const job = obj(j);
    const location = str(obj(job.location).name);
    const url = str(job.absolute_url);
    return {
      title: str(job.title), company, location, remote: isRemote(location), url, applyUrl: url,
      ats: "greenhouse" as const, board: slug,
      department: arr(job.departments).map((d) => str(obj(d).name)).filter(Boolean).join(", "),
      postedAt: str(job.first_published) || str(job.updated_at),
      description: clip(htmlToText(str(job.content)), MCP_JOB_SEARCH.descriptionChars),
    };
  });
}

async function lever(slug: string): Promise<JobListing[] | null> {
  const jobs = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`);
  if (!Array.isArray(jobs)) return null;
  return jobs.map((j) => {
    const job = obj(j);
    const cat = obj(job.categories);
    const location = str(cat.location) || arr(cat.allLocations).map(str).join(", ");
    const lists = arr(job.lists).map((l) => `${str(obj(l).text)}\n${htmlToText(str(obj(l).content))}`).join("\n");
    const created = Number(job.createdAt);
    return {
      title: str(job.text), company: titleCase(slug), location,
      remote: str(job.workplaceType) === "remote" || isRemote(location, str(cat.commitment)),
      url: str(job.hostedUrl), applyUrl: str(job.applyUrl) || str(job.hostedUrl),
      ats: "lever" as const, board: slug,
      department: [str(cat.department), str(cat.team)].filter(Boolean).join(" / "),
      postedAt: Number.isFinite(created) && created > 0 ? new Date(created).toISOString() : "",
      description: clip(`${str(job.descriptionPlain)}\n${lists}\n${str(job.additionalPlain)}`.trim(), MCP_JOB_SEARCH.descriptionChars),
    };
  });
}

async function ashby(slug: string): Promise<JobListing[] | null> {
  const body = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=false`);
  if (!body) return null;
  return arr(obj(body).jobs).filter((j) => obj(j).isListed !== false).map((j) => {
    const job = obj(j);
    const location = [str(job.location), ...arr(job.secondaryLocations).map((l) => str(obj(l).location))].filter(Boolean).join(", ");
    return {
      title: str(job.title), company: titleCase(slug), location,
      remote: job.isRemote === true || str(job.workplaceType).toLowerCase() === "remote" || isRemote(location),
      url: str(job.jobUrl), applyUrl: str(job.applyUrl) || str(job.jobUrl),
      ats: "ashby" as const, board: slug,
      department: [str(job.department), str(job.team)].filter(Boolean).join(" / "),
      postedAt: str(job.publishedAt),
      description: clip(str(job.descriptionPlain) || htmlToText(str(job.descriptionHtml)), MCP_JOB_SEARCH.descriptionChars),
    };
  });
}

const FETCHERS: Record<Ats, (slug: string) => Promise<JobListing[] | null>> = { greenhouse, lever, ashby };

export type JobQuery = {
  keywords?: string;
  location?: string;
  remoteOnly?: boolean;
  postedWithinDays?: number;
};

/** Every word of `keywords` (or one of its "a OR b" alternatives) appears in the title, team or description. */
function matchesKeywords(job: JobListing, keywords: string) {
  const alternatives = keywords.split(/\s+OR\s+|\s*\|\s*/).map((a) => a.toLowerCase().split(/\s+/).filter(Boolean)).filter((a) => a.length);
  if (!alternatives.length) return true;
  const titleText = `${job.title} ${job.department}`.toLowerCase();
  const all = `${titleText} ${job.description}`.toLowerCase();
  // Title words count fully; a description mention only when the title has some of them too.
  return alternatives.some((words) => words.every((w) => all.includes(w)) && words.some((w) => titleText.includes(w)));
}

export function filterJobs(jobs: JobListing[], q: JobQuery, now = Date.now()) {
  return jobs.filter((job) => {
    if (!job.title || !job.url) return false;
    if (q.keywords?.trim() && !matchesKeywords(job, q.keywords)) return false;
    if (q.remoteOnly && !job.remote) return false;
    if (q.location?.trim()) {
      const wanted = q.location.toLowerCase().split(/\s*(?:,|\bor\b|\|)\s*/).filter(Boolean);
      const where = job.location.toLowerCase();
      if (!wanted.some((w) => where.includes(w) || (w === "remote" && job.remote))) return false;
    }
    if (q.postedWithinDays && job.postedAt) {
      const t = Date.parse(job.postedAt);
      if (Number.isFinite(t) && now - t > q.postedWithinDays * 86_400_000) return false;
    }
    return true;
  });
}

/** Fetches every board (a few at a time) and reports which ones weren't found. */
export async function searchBoards(boards: Board[]) {
  const jobs: JobListing[] = [];
  const found = new Set<string>();
  const queue = [...boards];
  const worker = async () => {
    for (let board = queue.shift(); board; board = queue.shift()) {
      const list = await FETCHERS[board.ats](board.slug);
      if (list && list.length) {
        found.add(board.slug.toLowerCase());
        jobs.push(...list);
      } else if (list) {
        found.add(board.slug.toLowerCase());
      }
    }
  };
  await Promise.all(Array.from({ length: MCP_JOB_SEARCH.concurrency }, worker));
  const notFound = [...new Set(boards.map((b) => b.slug))].filter((s) => !found.has(s.toLowerCase()));
  return { jobs, notFound };
}
