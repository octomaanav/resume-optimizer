# Tailr Chrome extension

The extension reads job postings, matches keywords, fills in application forms
from your profile, and attaches your résumé or cover letter. It talks only to a
Tailr web app: your own on `localhost`, or the hosted one.

There are two copies of it:

| | Development copy | Store copy |
|---|---|---|
| Where | `chrome-extension/` in this repo | `dist/extension/` and `dist/tailr-extension-<version>.zip` |
| Made by | nothing, it's the source | `npm run package:extension` |
| Default app address | `http://localhost:3000` | the production URL (`https://tailr-oxzj.onrender.com` unless you pass another) |
| Can reach localhost | yes | no (localhost permissions removed) |
| Install | Load unpacked | Chrome Web Store, or Load unpacked from `dist/extension/` |

The address lives in `chrome-extension/config.js`. Anyone can still change it
in the sidebar under **Settings → Web app address**.

---

## 1. Use it locally (development)

For running the whole app on your own machine (see [LOCAL_SETUP.md](LOCAL_SETUP.md)).

1. Start the app: `npm run dev` (it serves `http://localhost:3000`).
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `chrome-extension/` folder.
4. Open `http://localhost:3000` in the same Chrome profile and sign in.
5. Click the Tailr icon on any page to open the sidebar, then **Settings →
   Connect & Sync**.

After editing extension code, click the reload icon on the Tailr card in
`chrome://extensions`, then refresh the job page.

App on another port or machine? Change **Web app address** in the sidebar, or
edit `defaultAppUrl` in `chrome-extension/config.js` (don't commit that
change).

---

## 2. Use it with the hosted app, without the store

Good for yourself or a few friends.

```bash
npm run package:extension
```

Then **Load unpacked** and choose `dist/extension/`. To share it, send the zip
from `dist/`; the other person unzips it and loads that folder the same way.

To point the build at a different deployment:

```bash
npm run package:extension -- --app-url=https://your-app.example.com
# or
TAILR_APP_URL=https://your-app.example.com npm run package:extension
```

The address must be `https://`.

---

## 3. Publish to the Chrome Web Store

### Before you start

- The hosted app must load without a browser warning. If Chrome shows
  "Dangerous site" for your Render address, get that cleared first
  (Google Search Console → Security issues → Request review). Store review
  checks the site too.
- The privacy policy is live at `<your app>/privacy` (from
  `app/privacy/page.tsx`). Deploy the app so that page exists before you
  submit.

### Steps

1. **Bump the version** in `chrome-extension/manifest.json` (every upload needs
   a higher version than the last one).
2. **Build the zip:** `npm run package:extension`. It checks that the keyword
   bundle is current, then writes `dist/tailr-extension-<version>.zip`.
3. **Developer account:** sign in at
   <https://chrome.google.com/webstore/devconsole> and pay the one-time $5
   registration fee.
4. **New item → upload** the zip.
5. **Store listing tab**
   - Description: see the text below.
   - Category: Productivity (Workflow & Planning).
   - Icon: taken from the zip (`icons/icon-128.png`).
   - Screenshots: at least one, 1280×800 or 640×400. Take them of the sidebar
     open on a real job posting, with the window sized to 1280×800.
   - Optional small promo tile: 440×280.
6. **Privacy tab**
   - Single purpose: "Help job seekers tailor their résumé and fill in job
     applications using their own saved profile."
   - Permission justifications: see the table below.
   - Remote code: **No** (all code ships in the package).
   - Data usage: tick **Personally identifiable information**, **Website
     content**, and **Authentication information** (the AI key). Confirm data is
     not sold, not used for unrelated purposes, not used for credit decisions.
   - Privacy policy URL: `https://tailr-oxzj.onrender.com/privacy`.
7. **Distribution tab:** choose **Unlisted** (only people with the link) or
   **Public**.
8. **Submit for review.** Because the extension runs on all sites, expect a
   manual review: a few days, sometimes a couple of weeks. You get an email
   with the result.

### Permission justifications

| Permission | Why Tailr needs it |
|---|---|
| `activeTab` | Opens the sidebar on the tab where the user clicks the toolbar icon. |
| `scripting` | Injects the form reader into the current tab and into embedded application frames (many job boards host the form in an iframe from another domain). |
| `tabs` | Finds the open, signed-in Tailr web app tab to sync the user's saved profile, and remembers which tab the sidebar belongs to. |
| `storage` | Keeps the user's settings, AI provider key, synced profile and last-built résumé PDF on their device. |
| Host access `https://*/*` and content script on all URLs | Job applications are hosted on thousands of company sites and ATS domains (Workday, Greenhouse, Lever, Ashby, and others), often inside cross-domain frames, so the extension must be able to read and fill forms on any site the user opens it on. It also calls the Tailr web app. |

### Listing description (edit to taste)

> Tailr helps you apply to jobs faster with your own background, not
> made-up claims.
>
> • Reads the job posting and shows which of its keywords your résumé covers.
> • Fills in application forms, including Workday work history, education,
>   links and skills, from your saved profile. It never guesses: fields it has
>   no answer for are left for you.
> • Builds a one-page résumé tailored to the posting, and a cover letter,
>   using only facts from your profile, and attaches them as PDFs.
> • Drafts answers to application questions with the AI provider you choose,
>   using your own API key.
>
> Requires a free Tailr account. Your documents stay in your browser; see the
> privacy policy for details.

### Updating a published extension

1. Bump `version` in `chrome-extension/manifest.json`.
2. `npm run package:extension`.
3. In the developer dashboard open the item → **Package → Upload new
   package**, then **Submit for review**. Users get the update automatically
   once it's approved.

If the production URL changes (for example a custom domain), rebuild with
`--app-url=` and publish an update. Existing users who saved an address in
**Settings** keep their saved one until they change it.
