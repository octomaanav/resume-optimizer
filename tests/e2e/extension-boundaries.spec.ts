import { test, expect, chromium } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';

test('submit toast reports a logged note only when tracking writes an application', async () => {
  const content = fs.readFileSync('chrome-extension/content.js', 'utf8');
  const start = content.indexOf('const observedSubmitForms');
  const end = content.indexOf('function showTailrToast(', start);
  const toasts: string[] = [];
  let result: { applicationId?: string; skipped?: boolean };
  const sandbox = vm.createContext({
    chrome: { runtime: { sendMessage: async () => result } },
    location: { href: 'https://example.test/job/apply' },
    document: { title: 'Job' },
    extractJobMeta: () => ({}),
    getJobKey: () => 'example.test/job',
    detectSite: () => 'generic',
    cachedScrape: null,
    showTailrToast: (text: string) => toasts.push(text),
  });
  const observe = vm.runInContext(content.slice(start, end) + '\nobserveFormSubmit', sandbox);
  async function submit(form = new EventTarget()) {
    observe([form]);
    expect(form.dispatchEvent(new Event('submit', { cancelable: true }))).toBe(true);
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  result = { skipped: true };
  await submit();
  expect(toasts).toEqual([]);
  result = { applicationId: 'app_test' };
  await submit();
  expect(toasts).toEqual(['✓ Submit noted in Tailr — confirm in the tracker to mark Applied']);

  const reusedForm = new EventTarget();
  observe([reusedForm]);
  await submit(reusedForm);
  await submit(reusedForm);
  expect(toasts).toHaveLength(3);
});

test('device tracker verifies the chosen tab origin before reading a session', async () => {
  const background = fs.readFileSync('chrome-extension/background.js', 'utf8');
  const start = background.indexOf('async function applyApplicationEventToDeviceWorkspace(');
  const end = background.indexOf('async function handleGenerateFieldAnswer(', start);
  const sandbox = vm.createContext({
    URL,
    location: { origin: 'https://unrelated.example.test' },
    fetch: () => { throw new Error('Tracker should not fetch from this tab'); },
    chrome: {
      tabs: { query: async () => [{ id: 42 }] },
      storage: { local: { get: async () => ({ workspaceOwner: 'synced-owner' }) } },
      scripting: {
        executeScript: async ({ args, func }: {
          args: [object, string, string];
          func: (payload: object, owner: string, origin: string) => Promise<object>;
        }) => [{ result: await func(...args) }],
      },
    },
  });
  const apply = vm.runInContext(background.slice(start, end) + '\napplyApplicationEventToDeviceWorkspace', sandbox);
  expect(await apply('https://app.example.test', { kind: 'autofill' })).toMatchObject({
    error: 'The app tab navigated away before logging applications.',
  });
});

test('extension autofill stays in its originating tab after active tab changes', async () => {
  const extension = path.resolve('chrome-extension');
  const context = await chromium.launchPersistentContext(test.info().outputPath('tab-boundary'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const id = worker.url().split('/')[2];
    await context.route('http://localhost:3000/boundary-*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Fake application</h1><label for="first">First name</label><input id="first">' }));
    const origin = await context.newPage(); await origin.goto('http://localhost:3000/boundary-a'); await origin.bringToFront();
    await worker.evaluate(async () => { const c = (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id: number }[]>; sendMessage(id: number, m: object): Promise<unknown> } } }).chrome; const [tab] = await c.tabs.query({ active: true, currentWindow: true }); await c.tabs.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY' }); });
    await expect(origin.locator(`iframe[src^="chrome-extension://"]`)).toBeVisible(); // the src uses a per-session id (use_dynamic_url)
    const sidebar = origin.frames().find(f => f.url().startsWith(`chrome-extension://${id}/`))!;
    const other = await context.newPage(); await other.goto('http://localhost:3000/boundary-b'); await other.bringToFront();
    const result = await sidebar.evaluate(async () => (globalThis as unknown as { chrome: { runtime: { sendMessage(m: object): Promise<unknown> } } }).chrome.runtime.sendMessage({ type: 'RELAY_TO_CONTENT', payload: { type: 'AUTOFILL', answers: [{ selector: '#first', text: 'Origin Only', label: 'First name' }] } }));
    expect(result).toMatchObject({ ok: true, filled: 1 });
    await expect(origin.locator('#first')).toHaveValue('Origin Only');
    await expect(other.locator('#first')).toHaveValue('');
  } finally { await context.close(); }
});

test('an arbitrary site cannot replace the synced extension profile through legacy storage', async () => {
  const extension = path.resolve('chrome-extension');
  const context = await chromium.launchPersistentContext(test.info().outputPath('storage-boundary'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(async () => (globalThis as unknown as { chrome: { storage: { local: { set(m: object): Promise<void> } } } }).chrome.storage.local.set({ profile: { name: 'Legitimate Synthetic Candidate' } }));
    const url = 'http://untrusted.example.test/poison';
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<script>localStorage.setItem('resume-optimizer-workspace-v1',JSON.stringify({profile:{name:'Injected Candidate'}}))</script><h1>Untrusted page</h1>` }));
    const page = await context.newPage(); await page.goto(url);
    // Wait for the actual isolated-world content script, not just page load.
    await expect.poll(async () => worker.evaluate(async () => {
      const c = (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id: number }[]>; sendMessage(id: number, m: object): Promise<{ fields?: unknown[] }> } } }).chrome;
      const [tab] = await c.tabs.query({ url: 'http://untrusted.example.test/poison' });
      try { return Boolean((await c.tabs.sendMessage(tab.id, { type: 'SCRAPE' })).fields); } catch { return false; }
    })).toBe(true);
    const profile = await worker.evaluate(async () => (globalThis as unknown as { chrome: { storage: { local: { get(k: string): Promise<{ profile: { name: string } }> } } } }).chrome.storage.local.get('profile'));
    expect(profile.profile.name).toBe('Legitimate Synthetic Candidate');
  } finally { await context.close(); }
});
