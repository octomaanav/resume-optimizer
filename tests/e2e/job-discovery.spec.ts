import { test, expect, request } from '@playwright/test';
import { boundJobCache, jobMatchesFilters, JobSourceSchema, normalizeFeed, matchJob, reconcileJobs, safeJobUrl, canonicalJobKey } from '../../app/lib/job-discovery';
import { ProfileSchema, defaultWorkspacePayload } from '../../app/lib/document-schemas';
import { encryptBackup, decryptBackup } from '../../app/lib/workspace-backup';
import fs from 'node:fs';
import vm from 'node:vm';
const source = { provider: 'greenhouse' as const, board: 'test', company: 'Test Employer' };
const makeJobs = () => normalizeFeed(source, { jobs: [
        { id: 1, title: 'Software Engineer', location: { name: 'Remote, US' }, absolute_url: 'https://job-boards.greenhouse.io/test/jobs/1', content: '<p>TypeScript React PostgreSQL</p><script>alert(1)</script>' },
        { id: 2, title: 'Software Developer', location: { name: 'New York' }, absolute_url: 'https://job-boards.greenhouse.io/test/jobs/2', content: 'Python' },
        { id: 3, title: 'Sales Manager', location: { name: 'London' }, absolute_url: 'https://job-boards.greenhouse.io/test/jobs/3', content: 'Sales' },
    ] });
test('normalizes, deduplicates and rejects unsafe sources and links', () => {
    expect(JobSourceSchema.safeParse({ ...source, board: '../../localhost' }).success).toBe(false);
    for (const url of ['javascript:alert(1)', 'http://localhost/', 'https://jobs.lever.co.evil.com/a', 'https://user:pass@jobs.lever.co/a'])
        expect(safeJobUrl(url)).toBe('');
    const jobs = makeJobs();
    expect(jobs).toHaveLength(3);
    expect(boundJobCache([...jobs,...jobs])).toHaveLength(3);
    expect(boundJobCache(Array.from({length:700},(_,i)=>({...jobs[0],id:String(i),url:`https://jobs.lever.co/test/${i}`,description:'界'.repeat(8000)}))).length).toBeLessThan(200);
    expect(jobs[0].description).toBe('TypeScript React PostgreSQL');
    expect(() => normalizeFeed(source, { jobs: [{ id: 1, title: 'bad', absolute_url: 'http://127.0.0.1', content: 'bad' }] })).toThrow();
    for (const url of ['https://careers.datadoghq.com/detail/test', 'https://www.mongodb.com/careers/jobs/test']) {
        expect(normalizeFeed(source,{jobs:[{id:123,title:'Software Engineer',absolute_url:url,content:'React',location:{name:'US'}}]})[0].url).toBe(url);
    }
    expect(safeJobUrl('https://careers.datadoghq.com.evil.test/detail/test')).toBe('');
    expect(safeJobUrl('https://www.mongodb.com:8443/careers/jobs/test')).toBe('');
    expect(() => normalizeFeed(source, { wrong: [] })).toThrow();
    expect(canonicalJobKey('https://jobs.lever.co/test/123/apply?source=x')).toBe(canonicalJobKey('https://jobs.lever.co/test/123'));
});
test('matches skill boundaries and reconciles closed versus unavailable boards', () => {
    const jobs = makeJobs();
    expect(jobMatchesFilters(jobs[2],{role:'software,',location:'',remoteOnly:false})).toBe(false);
    expect(jobMatchesFilters({...jobs[0],location:'Not Remote'},{role:'software',location:'',remoteOnly:true})).toBe(false);
    const profile = ProfileSchema.parse({ skills: ['React', 'C', 'TypeScript', 'Python'] });
    expect(matchJob(jobs[0], profile)).toEqual({ score: 50, matched: ['react', 'typescript'] });
    const next = reconcileJobs(jobs, [jobs[0]], [jobs[0].sourceKey]);
    expect(next[1].state).toBe('closed');
    expect(reconcileJobs(jobs, [], []).every(j => j.state === 'unverified')).toBe(true);
    const lever = normalizeFeed({ provider: 'lever', board: 'demo', company: 'Demo' }, [{ id: 'x', text: 'Engineer', hostedUrl: 'https://jobs.lever.co/demo/x', categories: { location: 'Remote' }, descriptionPlain: 'React', lists: [] }]);
    expect(lever[0].location).toBe('Remote');
});
test('discovery survives encrypted backup with profile and tracker', async () => {
    const workspace = defaultWorkspacePayload();
    workspace.settings.jobDiscovery.jobs = makeJobs();
    workspace.settings.jobDiscovery.skipped = [makeJobs()[0].id];
    const input = { version: 1 as const, profile: ProfileSchema.parse({}), workspace };
    const restored = await decryptBackup(await encryptBackup(input, 'test-passphrase-long'), 'test-passphrase-long');
    expect(restored.workspace.settings.jobDiscovery).toEqual(workspace.settings.jobDiscovery);
});
test('extension submit detection keeps saved until user confirms and deduplicates discovery', () => {
    const code = fs.readFileSync('chrome-extension/background.js', 'utf8');
    const start = code.indexOf('function normalizeJobKey(');
    const end = code.indexOf('\nasync function ', start);
    const ctx = vm.createContext({ crypto, URL, Date });
    vm.runInContext(code.slice(start, end), ctx);
    const key = 'jobs.lever.co/demo/123';
    const list = [{ id: 'existing', source: 'manual', jobUrl: `https://${key}`, jobKey: key, status: 'saved', events: [] }];
    ctx.list = list;
    const result = vm.runInContext(`mergeApplicationEvent(list,{kind:'submitted',url:'https://${key}/apply'})`, ctx);
    expect(result.entry.id).toBe('existing');
    expect(result.entry.status).toBe('saved');
    expect(result.entry.appliedDate).toBeUndefined();
    // The page toast must not claim a status change the tracker never made, nor fire when logging is disabled.
    const content = fs.readFileSync('chrome-extension/content.js', 'utf8');
    expect(content).not.toContain('status set to Applied');
    expect(content).toContain('if (result?.applicationId) {\n                showTailrToast("✓ Submit noted in Tailr');
});
test('extension content and background job keys agree, including trailing slashes', () => {
    const bg = fs.readFileSync('chrome-extension/background.js', 'utf8');
    const content = fs.readFileSync('chrome-extension/content.js', 'utf8');
    const extract = (code: string, name: string) => { const start = code.indexOf(`function ${name}(`); return code.slice(start, code.indexOf('\n}\n', start) + 3); };
    const ctx = vm.createContext({ URL, URLSearchParams, location: null as URL | null });
    vm.runInContext(extract(bg, 'normalizeJobKey') + extract(content, 'getJobKey'), ctx);
    for (const url of ['https://jobs.lever.co/demo/123', 'https://jobs.lever.co/demo/123/', 'https://jobs.lever.co/demo/123/apply/', 'https://job-boards.greenhouse.io/test/jobs/1/application?gh_jid=1']) {
        ctx.location = new URL(url);
        const contentKey = vm.runInContext('getJobKey()', ctx);
        expect(contentKey).toBe(vm.runInContext(`normalizeJobKey(${JSON.stringify(url)})`, ctx));
        expect(contentKey).toBe(canonicalJobKey(url));
    }
});
test('browser queue filters, skips, tailors and confirms through tracker without sharing profile', async ({ page, context, baseURL }) => {
    // Job discovery requires device storage. A signed-in user only gets device
    // storage when the deployment itself has cloud workspaces disabled, since
    // storageModeFor() always chooses cloud otherwise and Settings has no
    // per-user switch; run this against that deployment image.
    test.skip(process.env.E2E_CLOUD_DISABLED !== '1', 'Run against the cloud-disabled deployment image');
    const api = await request.newContext({ baseURL });
    const email = `jobs-${Date.now()}@example.com`;
    expect((await api.post('/api/auth/register', { data: { email, password: 'AuditPassword123!' } })).status()).toBe(201);
    const csrf = await (await api.get('/api/auth/csrf')).json();
    await api.post('/api/auth/callback/credentials', { form: { csrfToken: csrf.csrfToken, email, password: 'AuditPassword123!' }, headers: { 'X-Auth-Return-Redirect': '1' } });
    const owner = (await (await api.get('/api/auth/session')).json()).user.id;
    await context.addCookies((await api.storageState()).cookies);
    await page.goto('/jobs');
    await expect(page.getByRole('heading', { name: 'Find jobs', exact: true })).toBeVisible();
    await page.evaluate(async ({ owner, workspace }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('resume-optimizer-private', 1); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        await new Promise<void>((resolve, reject) => { const tx = db.transaction('workspaces', 'readwrite'); const store = tx.objectStore('workspaces'); const r = store.get(owner); r.onsuccess = () => { const v = r.result ?? { version: 1, profile: { name: 'Synthetic', skills: [], skillCategories: [], experience: [], projects: [], education: [] }, workspace }; v.profile.skills = ['TypeScript', 'React']; store.put(v, owner); }; tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
        db.close();
    }, { owner, workspace: defaultWorkspacePayload() });
    await page.reload();
    let sent: unknown;
    await page.route('**/api/jobs', async (route) => { sent = route.request().postDataJSON(); await route.fulfill({ json: { results: [{ key: 'greenhouse:test', jobs: makeJobs(), error: null }], checkedAt: Date.now() } }); });
    await page.getByLabel('Public employer boards', { exact: true }).fill('greenhouse:test:Test Employer');
    await page.getByRole('button', { name: 'Refresh public postings' }).click();
    await expect(page.getByRole('heading', { name: 'Software Engineer', exact: true })).toBeVisible();
    expect(sent).toEqual({ sources: [source] });
    await expect(page.getByText('Profile skill overlap: 100%', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm applied & next' })).toBeDisabled();
    await page.getByLabel('Remote locations only').check();
    await page.getByRole('button',{name:'Apply filters',exact:true}).click();
    await expect(page.getByText('1 matching roles',{exact:false})).toBeVisible();
    await page.getByLabel('Remote locations only').uncheck();
    await page.getByLabel('Location contains',{exact:true}).fill('New York');
    await page.getByRole('button',{name:'Apply filters',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Software Developer',exact:true})).toBeVisible();
    await page.getByLabel('Location contains',{exact:true}).fill('');
    await page.getByRole('button',{name:'Apply filters',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Software Engineer',exact:true})).toBeVisible();
    await page.setViewportSize({width:375,height:812});
    await page.screenshot({path:test.info().outputPath('job-queue-mobile.png'),fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);

    await page.getByRole('button', { name: 'Skip / next job' }).click();
    await expect(page.getByRole('heading', { name: 'Software Developer', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Software Developer', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Restore skipped (1)' }).click();
    await page.getByRole('button', { name: 'Tailor resume', exact: true }).click();
    await expect(page).toHaveURL(/optimize\/resume\?baseId=/);
    await expect(page.locator('textarea').first()).toHaveValue('TypeScript React PostgreSQL');
    await page.goto('/jobs');
    await expect(page.getByRole('link', { name: 'View timeline' })).toBeVisible();
    await page.getByLabel('I submitted this application on the employer website').check();
    await page.getByRole('button', { name: 'Confirm applied & next' }).click();
    await expect(page.getByRole('heading', { name: 'Software Developer', exact: true })).toBeVisible();
    await page.goto('/applications');
    await expect(page.getByRole('link', { name: 'Software Engineer', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Software Engineer', exact: true }).click();
    await expect(page.getByText('User confirmed submission on the employer website.', { exact: false })).toBeVisible();
    await page.goto('/jobs');
    await page.unroute('**/api/jobs');
    await page.route('**/api/jobs',route=>route.fulfill({json:{results:[{key:'greenhouse:test',jobs:[],error:'Feed unavailable'}]}}));
    await page.getByRole('button',{name:'Refresh public postings'}).click();
    await expect(page.getByRole('heading',{name:'No current roles in this queue'})).toBeVisible();
    await expect(page.getByText('3 unverified or stale',{exact:false})).toBeVisible();
    await page.unroute('**/api/jobs');
    await page.route('**/api/jobs',route=>route.fulfill({json:{results:[{key:'greenhouse:test',jobs:[],error:null}]}}));
    await page.getByRole('button',{name:'Refresh public postings'}).click();
    await expect(page.getByText('3 closed',{exact:false})).toBeVisible();
    await api.dispose();
});
test('feed endpoint requires auth and rejects arbitrary URLs', async ({ baseURL }) => {
    const api = await request.newContext({ baseURL });
    expect((await api.post('/api/jobs', { data: { sources: [source] } })).status()).toBe(401);
    const email = `feed-${Date.now()}@example.com`;
    await api.post('/api/auth/register', { data: { email, password: 'AuditPassword123!' } });
    const csrf = await (await api.get('/api/auth/csrf')).json();
    await api.post('/api/auth/callback/credentials', { form: { csrfToken: csrf.csrfToken, email, password: 'AuditPassword123!' }, headers: { 'X-Auth-Return-Redirect': '1' } });
    expect((await api.post('/api/jobs', { data: { sources: [{ ...source, board: 'https://127.0.0.1' }] } })).status()).toBe(400);
    expect((await api.post('/api/jobs', { data: { sources: [source], profile: { name: 'Should never be accepted' } } })).status()).toBe(400);
    if (process.env.LIVE_JOB_FEED === '1') {
        const response = await api.post('/api/jobs', { data: { sources: [{ provider: 'greenhouse', board: 'cloudflare', company: 'Cloudflare' }] } });
        expect(response.status()).toBe(200);
        const data = await response.json();
        expect(data.results[0].error).toBeNull();
        expect(data.results[0].jobs.length).toBeGreaterThan(0);
        console.log(`Live Cloudflare feed verified: ${data.results[0].jobs.length} safe public postings`);
    }
    await api.dispose();
});
