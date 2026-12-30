import { test, expect, request, chromium, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';
import { encryptBackup, decryptBackup } from '../../app/lib/workspace-backup';
import { emptyLocalSnapshot, parseLocalSnapshot, type LocalSnapshot } from '../../app/lib/local-workspace';
import { createResumeDraft } from '../../app/lib/document-schemas';

/*
 * Signed-in workspaces live in the account; users don't choose. API keys stay
 * in the browser (IndexedDB). A workspace a browser still holds from before is
 * moved into an empty account once, and never overwrites an account's data.
 */
let api: APIRequestContext;
let cookies: Awaited<ReturnType<BrowserContext['cookies']>>;
let owner: string;
const baseURL=process.env.E2E_BASE_URL || 'http://localhost:3000';
async function account(email: string) {
  const client=await request.newContext({baseURL});
  expect((await client.post('/api/auth/register',{data:{email,password:'AuditPassword123!'}})).status()).toBe(201);
  const csrf=await(await client.get('/api/auth/csrf')).json();
  await client.post('/api/auth/callback/credentials',{form:{csrfToken:csrf.csrfToken,email,password:'AuditPassword123!'},headers:{'X-Auth-Return-Redirect':'1'}});
  const session=await(await client.get('/api/auth/session')).json();
  return {client,owner:session.user.id as string,cookies:(await client.storageState()).cookies};
}
/** Puts a workspace in this browser's IndexedDB, as an older version of the app saved it. */
async function seedBrowser(page: Page, id: string, snapshot: LocalSnapshot) {
  await page.goto('/login');
  await page.evaluate(async ({id,snapshot})=>{
    localStorage.setItem(`resume-storage-mode:${id}`,'local'); // the old per-browser choice, now ignored
    const db:IDBDatabase=await new Promise((resolve)=>{const r=indexedDB.open('resume-optimizer-private',1);r.onupgradeneeded=()=>r.result.createObjectStore('workspaces');r.onsuccess=()=>resolve(r.result);});
    await new Promise(resolve=>{const tx=db.transaction('workspaces','readwrite');tx.objectStore('workspaces').put(snapshot,id);tx.oncomplete=resolve;});
    db.close();
  },{id,snapshot});
}
async function readBrowser(page: Page, id: string) {
  return page.evaluate(async id=>{
    const db:IDBDatabase=await new Promise((resolve)=>{const r=indexedDB.open('resume-optimizer-private',1);r.onsuccess=()=>resolve(r.result);});
    const snap=await new Promise<LocalSnapshot>(resolve=>{const g=db.transaction('workspaces').objectStore('workspaces').get(id);g.onsuccess=()=>resolve(g.result);});
    db.close();return snap;
  },id);
}
const oldBrowserWorkspace=(name: string)=>{
  const snap=emptyLocalSnapshot();snap.profile.name=name;
  snap.workspace.resumes=[createResumeDraft('Résumé saved in the browser')];
  snap.workspace.settings.groqApiKey='gsk_SYNTHETIC_DEVICE_KEY';snap.workspace.settings.personalContext='Context from the browser';
  return snap;
};

test.beforeAll(async()=>{
  const user=await account(`local-first-${Date.now()}@example.com`);api=user.client;cookies=user.cookies;owner=user.owner;
});
test.beforeEach(async({context})=>{await context.addCookies(cookies);});
test.afterAll(async()=>{await api?.dispose();});

async function createTrackedApplication(page: Page, role: string) {
  await page.goto('/applications/new');
  await page.getByLabel('Role', { exact: true }).fill(role);
  await page.getByRole('button', { name: 'Create application', exact: true }).click();
  await page.waitForURL(/\/applications\/app_/);
}

test('account profile, documents and a tracked application persist and reach the dashboard',async({page})=>{
  await page.goto('/profile');await page.getByLabel('Name',{exact:true}).fill('Account Workspace Candidate');await page.getByRole('button',{name:'Save',exact:true}).first().click();
  await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();await page.reload();await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Account Workspace Candidate');
  await page.goto('/resumes/new');await page.locator('input').first().fill('Base resume');await page.getByRole('button',{name:'Create resume',exact:true}).click();await page.waitForURL(/\/resumes\/(?!new)/);
  await page.reload();await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Base resume');
  await createTrackedApplication(page, 'Tracked Role');
  await page.reload();
  await expect(page.getByLabel('Role', { exact: true })).toHaveValue('Tracked Role');
  await page.goto('/');await expect(page.locator('main').getByRole('link').filter({hasText:'Base resume'})).toBeVisible();
});

test('Settings has no storage switch: the workspace is the account',async({page})=>{
  await page.goto('/profile');await page.getByLabel('Name',{exact:true}).fill('Account Candidate');await page.getByRole('button',{name:'Save',exact:true}).first().click();
  await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();
  expect((await(await api.get('/api/database/profiles/me')).json()).profile.name).toBe('Account Candidate');
  await page.goto('/settings');
  await expect(page.getByText(/saved to your TailR account/)).toBeVisible();
  await expect(page.getByRole('button',{name:/Open cloud workspace|Use device storage/})).toHaveCount(0);
  expect(await page.evaluate(id=>localStorage.getItem(`resume-storage-mode:${id}`),owner)).toBe('cloud');
});

test('a browser’s old workspace moves into an empty account once; API keys stay in the browser',async({browser})=>{
  const user=await account(`move-in-${Date.now()}@example.com`);
  const context=await browser.newContext({baseURL});
  try{
    await context.addCookies(user.cookies);const page=await context.newPage();
    await seedBrowser(page,user.owner,oldBrowserWorkspace('Browser Candidate'));
    await page.goto('/profile');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Browser Candidate');
    const profile=(await(await user.client.get('/api/database/profiles/me')).json()).profile;expect(profile.name).toBe('Browser Candidate');
    const ws=await(await user.client.get('/api/database/workspace/me')).json();
    expect(ws.workspace.resumes.map((r:{title:string})=>r.title)).toEqual(['Résumé saved in the browser']);
    expect(ws.workspace.settings.personalContext).toBe('Context from the browser');
    expect(JSON.stringify(ws)).not.toContain('gsk_SYNTHETIC');
    const left=await readBrowser(page,user.owner);
    expect(left.profile.name).toBe('');expect(left.workspace.resumes).toEqual([]);expect(left.workspace.settings.groqApiKey).toBe('gsk_SYNTHETIC_DEVICE_KEY');
    await page.goto('/settings');await expect(page.getByText(/This browser also has older data/)).toHaveCount(0);
  }finally{await context.close();await user.client.dispose();}
});

test('an account with data is never overwritten by a browser copy; Settings offers it',async({browser})=>{
  const user=await account(`keep-account-${Date.now()}@example.com`);
  const context=await browser.newContext({baseURL});
  try{
    expect((await user.client.put('/api/database/profiles/me',{data:{profile:{name:'Account Copy'}}})).status()).toBe(200);
    await context.addCookies(user.cookies);const page=await context.newPage();
    await seedBrowser(page,user.owner,oldBrowserWorkspace('Older Browser Copy'));
    await page.goto('/profile');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Account Copy');
    await page.goto('/settings');await expect(page.getByText(/This browser also has older data: Older Browser Copy, 1 résumés/)).toBeVisible();
    expect((await(await user.client.get('/api/database/profiles/me')).json()).profile.name).toBe('Account Copy');
    page.on('dialog',d=>d.accept());
    await page.getByRole('button',{name:'Use this browser’s data'}).click();
    await expect(page.getByText('Your account now has this browser’s data.'.replace('’',"'"))).toBeVisible();
    expect((await(await user.client.get('/api/database/profiles/me')).json()).profile.name).toBe('Older Browser Copy');
    await page.reload();await expect(page.getByText(/This browser also has older data/)).toHaveCount(0);
    expect((await readBrowser(page,user.owner)).workspace.settings.groqApiKey).toBe('gsk_SYNTHETIC_DEVICE_KEY');
  }finally{await context.close();await user.client.dispose();}
});

test('personal keys stay on device and never reach the account',async({page})=>{
  await page.goto('/settings');await page.getByRole('radio',{name:/Groq/}).click();await page.getByLabel('Groq API key',{exact:true}).fill('gsk_SYNTHETIC_NOT_A_REAL_KEY');await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();await page.reload();await expect(page.getByLabel('Groq API key',{exact:true})).toHaveValue('gsk_SYNTHETIC_NOT_A_REAL_KEY');
  const server=await(await api.get('/api/database/workspace/me')).json();
  expect(server.workspace.settings.aiProvider).toBe('groq');expect(JSON.stringify(server)).not.toContain('gsk_SYNTHETIC');
});

test('encrypted backup round trip excludes provider keys and rejects tampering',async()=>{
  const snapshot=emptyLocalSnapshot();snapshot.profile.name='Private Backup Candidate';snapshot.workspace.settings.groqApiKey='DO_NOT_EXPORT';
  const file=await encryptBackup(snapshot,'Long backup passphrase 123!');expect(file).not.toContain(snapshot.profile.name);expect(file).not.toContain('DO_NOT_EXPORT');
  const restored=await decryptBackup(file,'Long backup passphrase 123!');expect(restored.profile.name).toBe(snapshot.profile.name);expect(restored.workspace.settings.groqApiKey).toBe('');
  await expect(decryptBackup(file,'A wrong passphrase 123!')).rejects.toThrow('No data was changed');
  const bad=JSON.parse(file);bad.ciphertext='AAAA'+bad.ciphertext.slice(4);await expect(decryptBackup(JSON.stringify(bad),'Long backup passphrase 123!')).rejects.toThrow('No data was changed');
});

test('device snapshots from before the tracker keep existing data', () => {
  const snapshot = emptyLocalSnapshot();
  snapshot.profile.name = 'Existing Device Profile';
  const legacy = {
    ...snapshot,
    workspace: Object.fromEntries(
      Object.entries(snapshot.workspace).filter(([key]) => key !== 'applications'),
    ),
  };
  expect(parseLocalSnapshot(legacy)).toEqual(snapshot);
});

test('backup UI previews before restoring into the account, and wrong passwords change nothing',async({page})=>{
  await page.goto('/profile');await page.getByLabel('Name',{exact:true}).fill('Restorable Candidate');await page.getByRole('button',{name:'Save',exact:true}).first().click();await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();
  await page.goto('/settings');await page.getByLabel('Backup passphrase').fill('Keep this backup password!');
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download backup'}).click();const file=await download;const backupPath=await file.path();expect(backupPath).toBeTruthy();
  expect((await api.put('/api/database/profiles/me',{data:{profile:{name:'Changed Since Backup'}}})).status()).toBe(200);
  await page.getByLabel('Backup passphrase').fill('Wrong password for backup!');await page.getByLabel('Open encrypted backup').setInputFiles(backupPath!);await expect(page.locator("main").getByRole('alert')).toContainText('No data was changed');await expect(page.getByRole('button',{name:'Restore backup'})).toHaveCount(0);
  await page.getByLabel('Backup passphrase').fill('Keep this backup password!');await page.getByLabel('Open encrypted backup').setInputFiles(backupPath!);await expect(page.getByText(/Backup ready: Restorable Candidate/)).toBeVisible();
  await page.getByRole('button',{name:'Restore backup'}).click();await expect(page.getByText('Backup restored.')).toBeVisible();
  expect((await(await api.get('/api/database/profiles/me')).json()).profile.name).toBe('Restorable Candidate');
  await page.goto('/profile');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Restorable Candidate');
});

test('switching accounts never displays the previous account’s workspace',async({page,context})=>{
  await page.goto('/profile');await page.getByLabel('Name',{exact:true}).fill('First Account Private Name');await page.getByRole('button',{name:'Save',exact:true}).first().click();await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();
  const other=await account(`isolated-${Date.now()}@example.com`);
  try{await context.clearCookies();await context.addCookies(other.cookies);await page.reload();await page.waitForLoadState('networkidle');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('');
    await context.clearCookies();await context.addCookies(cookies);await page.reload();await page.waitForLoadState('networkidle');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('First Account Private Name');
  }finally{await other.client.dispose();}
});

test('the extension syncs the account workspace and saves Q&A to it',async()=>{
  test.setTimeout(120_000);
  const extension=path.resolve('chrome-extension');const c=await chromium.launchPersistentContext(test.info().outputPath('cloud-extension'),{channel:'chromium',headless:true,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
  try{
    await c.addCookies(cookies);
    const app=await c.newPage();await app.goto(`${baseURL}/profile`);await app.getByLabel('Name',{exact:true}).fill('Extension Candidate');await app.getByRole('button',{name:'Save',exact:true}).first().click();await expect(app.locator("main").getByText(/^Saved /)).toBeVisible();
    const worker=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker');const extensionId=worker.url().split('/')[2];
    const sidebar=await c.newPage();await sidebar.goto(`chrome-extension://${extensionId}/sidebar/sidebar.html`);
    const result=await sidebar.evaluate(async origin=>{
      const chrome=(globalThis as unknown as {chrome:{runtime:{sendMessage(m:object):Promise<{profile?:{name:string};error?:string}>}}}).chrome;
      return chrome.runtime.sendMessage({type:'SYNC_PROFILE',appUrl:origin});
    },baseURL);
    expect(result.error).toBeUndefined();expect(result.profile?.name).toBe('Extension Candidate');
    const now=Date.now();const saved=await sidebar.evaluate(async({origin,now})=>{
      const chrome=(globalThis as unknown as {chrome:{runtime:{sendMessage(m:object):Promise<{error?:string}>}}}).chrome;
      return chrome.runtime.sendMessage({type:'SAVE_QA_TEMPLATES',payload:{appUrl:origin,applicationAnswerDocs:[{id:'extension-answer',title:'Extension question',question:'Why this team?',templateAnswer:'I build useful tools.',createdAt:now,updatedAt:now}]}});
    },{origin:baseURL,now});expect(saved.error).toBeUndefined();
    await app.goto(`${baseURL}/application-questions`);await expect(app.getByText('Extension question',{exact:true})).toBeVisible();
    await app.close();
    const edited=await sidebar.evaluate(async origin=>{
      const chrome=(globalThis as unknown as {chrome:{runtime:{sendMessage(m:object):Promise<{error?:string;applicationAnswerDocs?:{id:string;templateAnswer:string}[]}>}}}).chrome;
      return chrome.runtime.sendMessage({type:'EDIT_SAVED_ANSWERS',payload:{appUrl:origin,ops:[{type:'upsert',id:'extension-answer',question:'Why this team?',templateAnswer:'Edited in the sidebar.'},{type:'upsert',question:'Expected salary',templateAnswer:'90,000 USD'}]}});
    },baseURL);
    expect(edited.error).toBeUndefined();
    expect(edited.applicationAnswerDocs?.map(d=>d.templateAnswer)).toEqual(['Edited in the sidebar.','90,000 USD']);
    // An account workspace is saved over HTTP: no app tab is opened for it.
    expect(c.pages().filter(p=>p.url().startsWith(baseURL))).toHaveLength(0);
    const ws=await(await api.get('/api/database/workspace/me')).json();
    expect(ws.workspace.applicationAnswerDocs.map((d:{templateAnswer:string})=>d.templateAnswer)).toEqual(['Edited in the sidebar.','90,000 USD']);
  }finally{await c.close();}
});

test('browser database failures pause editing rather than replacing saved data',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new Error('Synthetic blocked storage');}}));
  await page.goto('/profile');await expect(page.locator("main").getByRole('alert')).toContainText('Editing is paused');await expect(page.getByRole('button',{name:'Save',exact:true}).first()).toBeDisabled();
});

test('switching accounts never displays the previous account’s device workspace',async({page,context})=>{
  await page.goto('/profile');await page.getByLabel('Name',{exact:true}).fill('First Account Private Name');await page.getByRole('button',{name:'Save',exact:true}).first().click();await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();
  await createTrackedApplication(page, 'First Account Private Role');
  const other=await account(`isolated-local-${Date.now()}@example.com`);
  try{await context.clearCookies();await context.addCookies(other.cookies);await page.evaluate(id=>localStorage.setItem(`resume-storage-mode:${id}`,"local"),other.owner);await page.goto('/profile');await page.waitForLoadState('networkidle');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('');
    await page.goto('/applications');
    await expect(page.getByText('No applications tracked yet', { exact: true })).toBeVisible();
    await context.clearCookies();await context.addCookies(cookies);await page.goto('/profile');await page.waitForLoadState('networkidle');await expect(page.getByLabel('Name',{exact:true})).toHaveValue('First Account Private Name');
    await page.goto('/applications');
    await expect(page.getByRole('link', { name: 'First Account Private Role', exact: true })).toBeVisible();
  }finally{await other.client.dispose();}
});

test('cloud API never persists personal API keys ',async()=>{
  const r=await api.put('/api/database/workspace/me',{data:{settings:{groqApiKey:'FORBIDDEN_CLOUD_SECRET',geminiApiKey:'FORBIDDEN_CLOUD_SECRET'}}});
  if(r.status()===403)return;expect(r.status()).toBe(200);expect(JSON.stringify(await r.json())).not.toContain('FORBIDDEN_CLOUD_SECRET');
  expect(JSON.stringify(await(await api.get('/api/database/workspace/me')).json())).not.toContain('FORBIDDEN_CLOUD_SECRET');
});

test('cloud tracker requests stay bound to the synced account', async () => {
  const endpoint = '/api/database/workspace/me';
  const read = await api.get(endpoint, { headers: { 'x-tailr-workspace-owner': owner } });
  test.skip(read.status() === 403, 'Cloud storage is unavailable on this deployment');
  expect(read.status()).toBe(200);
  const other = await account(`cloud-tracker-switch-${Date.now()}@example.com`);
  try {
    const headers = { 'x-tailr-workspace-owner': owner };
    expect((await other.client.get(endpoint, { headers })).status()).toBe(409);
    expect((await other.client.put(endpoint, { headers, data: { applications: [] } })).status()).toBe(409);
  } finally {
    await other.client.dispose();
  }
});

test('generated resume project URLs cannot inject executable TeX',async()=>{
  const { renderJakeResumeTex }=await import('../../app/lib/jake-latex');
  const { ProfileSchema }=await import('../../app/lib/profile-model');
  const tex=renderJakeResumeTex({profile:ProfileSchema.parse({name:'Safe Link',projects:[{id:'p1',name:'Test',link:'https://example.com/}\\input{/etc/passwd}%',bullets:['Built a service.']}]})});
  expect(tex).not.toContain('\\input{/etc/passwd}');
  expect(tex).toContain('\\href{https://example.com/\\}');
});

 test('concurrent profile and settings saves retain both changes',async({page,context})=>{
  await page.goto('/profile');await page.getByLabel('Name',{exact:true}).fill('Concurrent Candidate');
  const other=await context.newPage();await other.goto('/settings');await other.getByLabel('Personal context',{exact:true}).fill('Independent device context');
  await Promise.all([page.getByRole('button',{name:'Save',exact:true}).first().click(),other.getByRole('button',{name:'Save',exact:true}).click()]);
  await expect(page.locator("main").getByText(/^Saved /)).toBeVisible();await expect(other.locator("main").getByText(/^Saved /)).toBeVisible();
  await page.reload();await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Concurrent Candidate');
  await other.reload();await expect(other.getByLabel('Personal context',{exact:true})).toHaveValue('Independent device context');
});

test('default deployment refuses cloud saves and hosted Ollama probes',async()=>{
  test.skip(process.env.E2E_CLOUD_DISABLED!=='1','Run against the default private deployment image');
  for(const route of ['/api/database/profiles/me','/api/database/workspace/me']){
    expect((await api.get(route)).status()).toBe(403);
    expect((await api.put(route,{data:{}})).status()).toBe(403);
  }
  expect((await api.get('/api/ai/ollama-health',{headers:{'x-ollama-base-url':'http://169.254.169.254'}})).status()).toBe(403);
  const blocked=await api.post('/api/ai/generate',{headers:{'x-ai-provider':'ollama','x-ollama-base-url':'http://169.254.169.254'},data:{kind:'profileBullet',profile:{name:'Synthetic privacy audit'},profileBulletDraft:'Built an accessible dashboard.'}});
  expect(blocked.status(),await blocked.text()).toBe(403);
});

