import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { cpus, homedir, platform, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ProfileSchema } from './profile-model';
import { BLANK_LATEX_STARTER, RESUME_TEMPLATES } from './resume-templates';

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
export class LatexCompileError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}
/** The document needs a package, font or format that is not in the local cache. */
class MissingTexFileError extends LatexCompileError {}

// Tectonic's actual cache directory name is platform-specific and does not
// match a plain "Tectonic" guess (macOS, for instance, uses the qualifier
// "TectonicProject.Tectonic"). Ask the binary itself instead of guessing —
// a wrong guess here silently starves the sandbox's package-cache read
// access below and every compile fails with a spurious "file not found".
// Memoized: the answer never changes for a given binary + env for the life
// of the process.
let cachedTectonicCacheDir: Promise<string> | undefined;
function resolveTectonicCacheDir(binary: string, env: NodeJS.ProcessEnv): Promise<string> {
  return cachedTectonicCacheDir ??= execute(binary, ['-X', 'show', 'user-cache-dir'], { timeout: 10_000, env })
    .then(({ stdout }) => path.dirname(stdout.trim()))
    .catch(() => path.join(env.XDG_CACHE_HOME ?? '', 'Tectonic'));
}

/** Raw TeX is a program: run it without app secrets, network access or host files.
 * Cached packages are read-only. A missing OS sandbox fails closed.
 */
async function compileIsolatedLatexInner(latex: string): Promise<Uint8Array> {
  const resolver = require('node-latex-compiler').platformResolver as { resolveTectonicExecutable: (options: object) => string | null };
  const binary = resolver.resolveTectonicExecutable({});
  if (!binary) throw new LatexCompileError('LaTeX compiler is unavailable.', 503);
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'resume-tex-')));
  try {
    await writeFile(path.join(dir, 'document.tex'), latex);
    const cacheParent = process.env.XDG_CACHE_HOME || (platform() === 'darwin' ? path.join(homedir(), 'Library/Caches') : path.join(homedir(), '.cache'));
    const compilerEnv: NodeJS.ProcessEnv = { NODE_ENV: 'production', PATH: '/usr/bin:/bin', HOME: homedir(), XDG_CACHE_HOME: cacheParent, TECTONIC_UNTRUSTED_MODE: '1' };
    const cache = await resolveTectonicCacheDir(binary, compilerEnv);
    const args = ['--untrusted', '--only-cached', '--outdir', dir, path.join(dir, 'document.tex')];
    let command: string;
    let sandboxArgs: string[];
    if (platform() === 'darwin' && existsSync('/usr/bin/sandbox-exec')) {
      const allowedReads = ['/System', '/usr/bin', '/usr/lib', '/usr/share', '/Library/Fonts', '/dev', path.dirname(binary), cache, dir];
      // JSON string escaping is also valid for these literal sandbox strings.
      const subpath = (p: string) => `(subpath ${JSON.stringify(p)})`;
      const parents = new Set<string>();
      for (const entry of allowedReads) {
        for (let parent = path.dirname(entry); !parents.has(parent); parent = path.dirname(parent)) {
          parents.add(parent);
          if (parent === path.dirname(parent)) break;
        }
      }
      // dyld/TeX open parent directories during resource discovery. Grant the
      // directories themselves, never the files or subdirectories they contain.
      const directoryReads = [...parents].map(p => `(literal ${JSON.stringify(p)})`).join(' ');
      const policy = `(version 1)(allow default)(deny network*)
        (deny file-read-data (require-not (require-any ${directoryReads} ${allowedReads.map(subpath).join(' ')})))
        (deny file-write* (require-not (require-any ${subpath(dir)} (literal "/dev/null"))))`;
      command = '/usr/bin/sandbox-exec'; sandboxArgs = ['-p', policy, binary, ...args];
    } else if (platform() === 'linux' && existsSync('/usr/bin/bwrap')) {
      command = '/usr/bin/bwrap';
      sandboxArgs = ['--unshare-all', '--die-with-parent', '--new-session', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp'];
      for (const entry of ['/usr/bin', '/usr/lib', '/usr/share/fonts', '/usr/share/fontconfig', '/lib', '/lib64', '/etc/fonts', path.dirname(binary), cache]) {
        if (existsSync(entry)) sandboxArgs.push('--ro-bind', entry, entry);
      }
      sandboxArgs.push('--bind', dir, dir, '--chdir', dir, binary, ...args);
    } else {
      throw new LatexCompileError('PDF compilation requires an OS sandbox (macOS sandbox-exec or Linux bubblewrap).', 503);
    }
    try {
      const output = await execute(command, sandboxArgs, {
        cwd: dir, timeout: 20_000, killSignal: "SIGKILL", maxBuffer: 1_000_000, encoding: "utf8",
        env: compilerEnv,
      });
      // TeX can produce a PDF despite a denied optional input; never silently
      // deliver a document that omitted a requested resource.
      if (/not permitted|permission denied|not found|could not (?:open|find)/i.test(output.stderr)) {
        throw new LatexCompileError('LaTeX references an unavailable or disallowed resource. Use self-contained source and cached packages.');
      }
      return new Uint8Array(await readFile(path.join(dir, 'document.pdf')));
    } catch (error) {
      if (error instanceof LatexCompileError) throw error;
      const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr) : "";
      if (platform() === "linux" && /namespace|bwrap:.*(?:not permitted|permission denied)/i.test(stderr)) {
        throw new LatexCompileError('This host does not permit the custom-LaTeX sandbox. Generated resume PDFs and .tex export remain available.', 503);
      }
      const Failure = isMissingTexFile(stderr) || isCacheEmpty(cache) ? MissingTexFileError : LatexCompileError;
      throw new Failure('LaTeX compilation failed or timed out. Use self-contained source and cached packages.');
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const COMPILE_TIMEOUT_MS = 20_000;
/** A cold cache fetches roughly 100 small files, so it needs far longer. */
const DOWNLOAD_TIMEOUT_MS = 110_000;
const REFILL_INTERVAL_MS = 10 * 60_000;

/** Tectonic's wording when --only-cached meets a package, font or format it has not downloaded. */
const isMissingTexFile = (stderr: string) =>
  /failed to open input file|not found|no such file|can(?:'|no)t find|could not (?:open|find|load)/i.test(stderr);
const isDownloadFailure = (stderr: string) => /from the internet|failed to download|error sending request|network connection/i.test(stderr);
/** An emptied cache has no compiled LaTeX format; the sandbox cannot write one. */
function isCacheEmpty(cache: string) {
  try { return !readdirSync(path.join(cache, 'formats')).some(name => name.endsWith('.fmt')); } catch { return true; }
}
const stderrOf = (error: unknown) =>
  error && typeof error === 'object' && 'stderr' in error ? String(error.stderr) : '';

/** Only for our fixed templates after escaping every profile field. Never use for custom TeX.
 *
 * Runs from the local package cache. That cache lives in the OS cache folder, which
 * cleanup tools empty, so a missing file is downloaded once instead of failing every
 * export from then on. Only package names are requested; the document stays local.
 */
async function compileTrustedTemplateLatexInner(latex: string): Promise<Uint8Array> {
  const resolver = require('node-latex-compiler').platformResolver as { resolveTectonicExecutable: (options: object) => string | null };
  const binary = resolver.resolveTectonicExecutable({});
  if (!binary) throw new LatexCompileError('LaTeX compiler is unavailable.', 503);
  const dir = await mkdtemp(path.join(tmpdir(), 'resume-template-'));
  const cacheParent = process.env.XDG_CACHE_HOME || (platform() === 'darwin' ? path.join(homedir(), 'Library/Caches') : path.join(homedir(), '.cache'));
  const run = (download: boolean) => execute(binary, ['--untrusted', ...(download ? [] : ['--only-cached', '--reruns=0']), '--outdir', dir, path.join(dir, 'document.tex')], {
    cwd: dir, timeout: download ? DOWNLOAD_TIMEOUT_MS : COMPILE_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 1_000_000,
    env: { NODE_ENV: 'production', PATH: '/usr/bin:/bin', HOME: homedir(), XDG_CACHE_HOME: cacheParent, TECTONIC_UNTRUSTED_MODE: '1' },
  });
  try {
    await writeFile(path.join(dir, 'document.tex'), latex);
    try {
      await run(false);
    } catch (error) {
      const stderr = stderrOf(error);
      if (!isMissingTexFile(stderr) && !isDownloadFailure(stderr) && !isCacheEmpty(path.join(cacheParent, 'Tectonic'))) throw error;
      try {
        await run(true);
      } catch (downloadError) {
        const timedOut = Boolean((downloadError as { killed?: boolean }).killed);
        if (!timedOut && !isDownloadFailure(stderrOf(downloadError))) throw downloadError;
        console.error('[latex] package download failed:', stderrOf(downloadError).slice(-500));
        throw new LatexCompileError('LaTeX packages are missing and could not be downloaded. Check your internet connection and try again.', 503);
      }
    }
    return new Uint8Array(await readFile(path.join(dir, 'document.pdf')));
  } catch (error) {
    if (error instanceof LatexCompileError) throw error;
    console.error('[latex] template compile failed:', stderrOf(error).slice(-500) || error);
    throw new LatexCompileError('Template compilation failed or timed out. Please try again.');
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Synthetic resume that touches every font and section the templates use. */
const CACHE_PROFILE = ProfileSchema.parse({
  name: 'Package Check', email: 'check@example.invalid', phone: '555-0100', location: 'Test City', summary: 'Builds software.',
  links: [{ label: 'Website', url: 'https://example.invalid' }],
  skillCategories: [{ id: 'c', label: 'Languages', items: ['TypeScript'] }],
  experience: [{ id: 'e', company: 'Example', title: 'Engineer', location: 'Test City', start: '2020', end: '2021', bullets: ['Built 6 interfaces and added 40 tests.'] }],
  projects: [{ id: 'p', name: 'Example', role: 'Lead', tech: ['TypeScript'], link: 'https://example.invalid', start: '2020', end: '2021', bullets: ['Added 3 features.'] }],
  education: [{ id: 'd', school: 'Example University', degree: 'BS', location: 'Test City', start: '2020', end: '2024', details: ['Coursework'] }],
});
let lastRefill = 0;

/** Custom TeX has no network access, so refill the cache from our own templates and retry it. */
async function compileIsolatedWithRefill(latex: string): Promise<Uint8Array> {
  try {
    return await compileIsolatedLatexInner(latex);
  } catch (error) {
    if (!(error instanceof MissingTexFileError) || Date.now() - lastRefill < REFILL_INTERVAL_MS) throw error;
    const ownDocuments = RESUME_TEMPLATES.map(t => t.render({ profile: CACHE_PROFILE, highlightMetrics: true }));
    for (const source of [...ownDocuments, BLANK_LATEX_STARTER]) await compileTrustedTemplateLatexInner(source);
    lastRefill = Date.now();
    return await compileIsolatedLatexInner(latex);
  }
}

// Bounded worker pool: concurrency 1 on memory-capped 512 MB containers, up to 4 on
// multi-core desktops/servers with ample RAM so batch PDFs compile in parallel.
const MAX_QUEUED_COMPILES = 24;

let cachedConcurrency: number | undefined;
/** How many Tectonic compiles run concurrently on this host. */
export function latexCompilerConcurrency(): number {
  if (cachedConcurrency !== undefined) return cachedConcurrency;
  const fromEnv = Number.parseInt(process.env.LATEX_COMPILER_CONCURRENCY ?? '', 10);
  if (Number.isFinite(fromEnv) && fromEnv >= 1 && fromEnv <= 8) {
    return (cachedConcurrency = fromEnv);
  }
  if (platform() === 'linux') {
    try {
      const limitText = readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
      const limit = Number(limitText);
      if (Number.isFinite(limit) && limit <= 1.5 * 1024 * 1024 * 1024) {
        return (cachedConcurrency = 1);
      }
    } catch {
      // Not cgroup v2 or unlimited; fall through to host RAM check.
    }
  }
  if (totalmem() >= 4 * 1024 * 1024 * 1024) {
    return (cachedConcurrency = Math.min(4, Math.max(2, Math.floor(cpus().length / 2))));
  }
  return (cachedConcurrency = 1);
}

type CompilerPool = { active: number; waiters: Array<() => void> };
const compilerGlobal = globalThis as typeof globalThis & {
  __resumePdfPool?: CompilerPool;
  __compiledPdfCache?: Map<string, Uint8Array>;
  __inFlightPdfBuilds?: Map<string, Promise<Uint8Array>>;
};

async function withCompilerSlot<T>(job: () => Promise<T>): Promise<T> {
  const pool = compilerGlobal.__resumePdfPool ??= { active: 0, waiters: [] };
  const limit = latexCompilerConcurrency();
  if (pool.active + pool.waiters.length >= MAX_QUEUED_COMPILES) {
    throw new LatexCompileError('PDF export is busy. Please try again shortly.', 429);
  }
  if (pool.active >= limit) {
    await new Promise<void>(resolve => pool.waiters.push(resolve));
  }
  pool.active++;
  try {
    if (platform() === "linux") {
      try {
        const [limitText, usedText, statText] = await Promise.all([
          readFile('/sys/fs/cgroup/memory.max', 'utf8'),
          readFile('/sys/fs/cgroup/memory.current', 'utf8'),
          readFile('/sys/fs/cgroup/memory.stat', 'utf8').catch(() => ''),
        ]);
        // memory.current counts file cache too, which the kernel drops under
        // pressure; counting it would refuse builds that would fit.
        const reclaimable = Number(/^inactive_file (\d+)$/m.exec(statText)?.[1] ?? 0);
        const limitBytes = Number(limitText.trim()), used = Number(usedText.trim()) - reclaimable;
        if (Number.isFinite(limitBytes) && Number.isFinite(used) && limitBytes - used < 256 * 1024 * 1024) {
          throw new LatexCompileError('PDF export needs more free server memory. Try again shortly, or download the .tex file and compile locally.', 503);
        }
      } catch (error) {
        if (error instanceof LatexCompileError) throw error;
        // A non-container host may not expose cgroup v2 memory counters.
      }
    }
    return await job();
  } finally {
    pool.active--;
    const next = pool.waiters.shift();
    if (next) next();
  }
}
/**
 * Recently compiled documents by their source. The same résumé is compiled
 * again and again (every autofill attach, every Download PDF, each step of the
 * one-page fit), and each compile takes seconds; identical TeX gives the same
 * PDF, so it is built once. Small, so it never holds much memory.
 */
const COMPILED_CACHE_SIZE = 64;
const compiledCache = compilerGlobal.__compiledPdfCache ??= new Map<string, Uint8Array>();
const inFlightCompiles = compilerGlobal.__inFlightPdfBuilds ??= new Map<string, Promise<Uint8Array>>();

function abortCompileError(): Error {
  const err = new Error('PDF compilation aborted.');
  err.name = 'AbortError';
  return err;
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortCompileError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortCompileError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => { signal.removeEventListener('abort', onAbort); resolve(val); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

async function cachedCompile(
  kind: string,
  latex: string,
  compile: () => Promise<Uint8Array>,
  dedupeInFlight = false,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const key = `${kind}:${createHash('sha256').update(latex).digest('hex')}`;
  const hit = compiledCache.get(key);
  if (hit) {
    compiledCache.delete(key);
    compiledCache.set(key, hit); // most recently used last
    return hit.slice();
  }
  if (signal?.aborted) throw abortCompileError();
  if (dedupeInFlight) {
    const existing = inFlightCompiles.get(key);
    if (existing) return (await raceAbort(existing, signal)).slice();
  }
  const run = (async () => {
    const bytes = await compile();
    compiledCache.set(key, bytes.slice());
    while (compiledCache.size > COMPILED_CACHE_SIZE) compiledCache.delete(compiledCache.keys().next().value!);
    return bytes;
  })();
  if (dedupeInFlight) inFlightCompiles.set(key, run);
  try {
    return (await raceAbort(run, signal)).slice();
  } finally {
    if (dedupeInFlight) inFlightCompiles.delete(key);
  }
}

/**
 * Per-account queue for hand-written TeX. Each account uses at most one worker
 * slot at a time so one user can never starve the shared compiler pool, while
 * batch runs (e.g. preparing 5 applications in parallel) queue cleanly instead
 * of failing with 429.
 */
const MAX_OWNER_QUEUED_CUSTOM = 10;
type CustomOwnerLane = { active: boolean; waiters: Array<() => void> };
const customOwnerLanes = (globalThis as typeof globalThis & { __customOwnerLanes?: Map<string, CustomOwnerLane> }).__customOwnerLanes ??= new Map<string, CustomOwnerLane>();

/** Compiles hand-written TeX in the sandbox. `owner` limits it to one active compile at a time per account (up to MAX_OWNER_QUEUED_CUSTOM queued). */
export function compileIsolatedLatex(latex: string, owner?: string, signal?: AbortSignal) {
  return cachedCompile('isolated', latex, async () => {
    let lane: CustomOwnerLane | undefined;
    if (owner) {
      lane = customOwnerLanes.get(owner);
      if (!lane) {
        lane = { active: false, waiters: [] };
        customOwnerLanes.set(owner, lane);
      }
      if (lane.active || lane.waiters.length > 0) {
        if (lane.waiters.length >= MAX_OWNER_QUEUED_CUSTOM - 1) {
          throw new LatexCompileError('Your previous PDF is still building. Wait for it to finish, then try again.', 429);
        }
        await new Promise<void>((resolve) => lane!.waiters.push(resolve));
      }
      lane.active = true;
    }
    try {
      return await withCompilerSlot(() => compileIsolatedWithRefill(latex));
    } finally {
      if (owner && lane) {
        const next = lane.waiters.shift();
        if (next) {
          next();
        } else {
          lane.active = false;
          customOwnerLanes.delete(owner);
        }
      }
    }
  }, true, signal);
}
export function compileTrustedTemplateLatex(latex: string, signal?: AbortSignal) {
  return cachedCompile('trusted', latex, () => withCompilerSlot(() => compileTrustedTemplateLatexInner(latex)), true, signal);
}
