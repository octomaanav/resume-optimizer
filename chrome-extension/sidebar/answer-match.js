/**
 * answer-match.js — decides which stored answer, if any, belongs to a form field.
 *
 * Pure functions, no DOM and no network. A field is answered only from the
 * profile or a saved Q&A answer. Anything else
 * returns null and autofill skips it, so every rule here prefers skipping over
 * putting the wrong answer on an application.
 */
var TailrAnswers = (() => {
  const normalize = (s) =>
    String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9+#\s]/g, " ").replace(/\s+/g, " ").trim();

  /** The question itself: first line, without "(optional)" or required marks. */
  function questionLine(label) {
    const line = String(label || "").split(/\n|\s\|\s/).map((s) => s.trim()).find(Boolean) || "";
    return line.toLowerCase().replace(/’/g, "'").replace(/\([^)]*\)/g, " ").replace(/[*✱﹡·•:]/g, " ").replace(/\s+/g, " ").trim();
  }

  // "If you selected other, please explain" depends on another answer.
  const FOLLOW_UP_RE = /^\W*(?:optional\W*)?if\b|\bif (?:yes|no|other|you (?:selected|answered|chose|checked|indicated|said|responded))\b/i;
  const isFollowUp = (label) => FOLLOW_UP_RE.test(String(label || "").trim());

  // ─── Profile facts ──────────────────────────────────────────────────────────

  const ASKS_FOR_PROSE_OR_YES_NO = /^(?:are|is|do|does|did|have|has|had|can|could|will|would|should|may|why|how|describe|explain|tell|share|please (?:describe|explain|tell|share|elaborate|confirm)|i)\b/;
  // Someone else's details, or a fact about the name rather than the name.
  const NOT_THE_APPLICANT = /\b(?:emergency|references?|referr\w*|referral|manager|supervisor|recruiter|parent|spouse|guardian|friend|relative|pronounc\w*|pronunciation|user ?name|file name)\b/;

  function profileAnswer(label, profile) {
    if (!profile) return null;
    const l = questionLine(label);
    const words = l.split(" ").length;
    if (!l || ASKS_FOR_PROSE_OR_YES_NO.test(l) || NOT_THE_APPLICANT.test(l)) return null;

    const links = profile.links || [];
    const link = (kw) => links.find((x) => `${x.label || ""} ${x.url || ""}`.toLowerCase().includes(kw))?.url || null;
    const personalSite = () =>
      link("portfolio") || link("website") || links.find((x) => x.url && !/linkedin\.com|github\.com/i.test(x.url))?.url || null;
    if (words <= 14) {
      if (/\blinked ?in\b/.test(l)) return link("linkedin");
      if (/\bgit ?hub\b/.test(l)) return link("github");
    }
    if (/^(?:which|what) (?:school|university|college)\b/.test(l)) return profile.education?.[0]?.school || null;
    if (words > 8) return null;

    if (/\b(?:portfolio|website|personal site)\b/.test(l)) return personalSite();

    const name = (profile.name || "").trim().split(/\s+/).filter(Boolean);
    if (/\bmiddle (?:name|initial)\b/.test(l)) return null;
    if (/\b(?:first|given|preferred) (?:first )?name\b/.test(l)) return name[0] || null;
    if (/\b(?:last|family) name\b|\bsurname\b/.test(l)) return name.slice(1).join(" ") || null;
    if (/\b(?:full|legal|your|candidate|applicant) name\b|^name$|^what is your name\b/.test(l)) return profile.name || null;

    if (/\be-?mail\b/.test(l)) return profile.email || null;
    if (/\b(?:phone|mobile|telephone|contact number|cell)\b/.test(l))
      return /\b(?:country|code|extension|ext|type|device)\b/.test(l) ? null : profile.phone || null;

    const place = (profile.location || "").split(",").map((s) => s.trim());
    if (/^(?:current )?city$/.test(l)) return place[0] || null;
    if (/^(?:current )?(?:state|province)(?: ?(?:\/|or) ?(?:state|province|region))?$/.test(l)) return place[1] || null;
    if (/^(?:current )?country(?: of residence)?$/.test(l)) return place[2] || null;
    if (/^(?:your |current |home )*location$|^city, ?state|^(?:where are you|what is your)(?: current(?:ly)?)? (?:located|based|location)/.test(l)) return profile.location || null;

    const jobs = [...(profile.experience || [])].sort((a, b) => (Date.parse(b.start || "") || 0) - (Date.parse(a.start || "") || 0));
    const current = jobs.find((e) => !e.end?.trim() || /^(?:present|current|now)$/i.test(e.end.trim()));
    if (/^current (?:company|employer|organi[sz]ation)(?: name)?$/.test(l)) return current?.company || null;
    if (/^(?:(?:most recent|latest) (?:company|employer)(?: name)?|company name)$/.test(l)) return jobs[0]?.company || null;
    if (/^current (?:job )?(?:title|role|position)$/.test(l)) return current?.title || null;
    if (/^(?:(?:most recent|latest) )?job title$|^(?:most recent|latest) (?:title|role|position)$/.test(l)) return jobs[0]?.title || null;

    const school = profile.education?.[0];
    if (!school) return null;
    if (/^(?:overall |cumulative |current |undergraduate )*gpa$|grade point average/.test(l))
      return (school.details || []).join(" ").match(/GPA\s*:?\s*(\d(?:\.\d+)?)/i)?.[1] || null;
    if (/\bgraduation year\b|\byear of graduation\b/.test(l)) return school.end?.match(/\d{4}/)?.[0] || null;
    if (/\bgraduation\b|\bgrad date\b/.test(l)) return school.end || null;
    if (/\b(?:school|university|college)\b/.test(l)) return school.school || null;
    if (/\b(?:major|field of study|discipline|area of study)\b/.test(l)) return school.major || school.degree?.split(/\s+in\s+/i)[1] || null;
    if (/\bdegree\b|^(?:highest )?level of education/.test(l)) return school.degree || null;
    return null;
  }

  const IDENTITY_RE = /\b(?:(?:first|last|full|legal|preferred|given|family|your) name|surname|e-?mail|phone|mobile|telephone|linked ?in|git ?hub)\b|^name$/;

  // ─── Voluntary self-identification ──────────────────────────────────────────

  const DEMOGRAPHIC_RE = /\b(?:gender|sex|race|racial|ethnic\w*|hispanic|latin[oax]|veteran|military|disab\w*|transgender|pronouns?|sexual orientation|lgbt\w*)\b/i;

  /**
   * Which self-ID question this is, so a saved answer to "Gender" can answer
   * "What is your gender identity?" but never "Are you transgender?". null for
   * questions only an answer saved word for word may fill.
   */
  function selfIdCategory(text) {
    const l = String(text || "").toLowerCase();
    if (!DEMOGRAPHIC_RE.test(l) || /accommodat|spouse|sexual orientation|lgbt|transgender/.test(l)) return null;
    if (/pronouns?/.test(l)) return "pronouns";
    if (/veteran|military/.test(l)) return "veteran";
    if (/disab/.test(l)) return "disability";
    if (/hispanic|latin[oax]/.test(l) && !/\brace\b|racial/.test(l)) return "hispanic";
    if (/\brace\b|racial|ethnic/.test(l)) return "race";
    if (/\b(?:gender|sex)\b/.test(l)) return "gender";
    return null;
  }

  /**
   * A saved answer to the same kind of self-ID question in other words; the
   * closest wording wins, then this board, then the newest. A free-text box
   * ("describe in your own words") is only filled for pronouns.
   */
  function selfIdSaved(field, docs, site) {
    const want = selfIdCategory(field.label);
    if (!want || (field.kind === "text" && want !== "pronouns")) return null;
    // Shared words only rank answers already known to fit, so a loose overlap is fine here.
    const asked = contentWords(normalize(field.label));
    const overlap = (q) => {
      const words = contentWords(normalize(q));
      const shared = [...words].filter((w) => asked.has(w)).length;
      return shared / (words.size + asked.size - shared || 1);
    };
    let best = null, bestRank = -1;
    for (const doc of docs || []) {
      if (!doc.templateAnswer?.trim()) continue;
      if (selfIdCategory(doc.question || doc.title) !== want) continue;
      const rank = overlap(doc.question || doc.title) +
        ((doc.source || "").trim().toLowerCase() === (site || "").toLowerCase() ? 0.01 : 0) + (doc.updatedAt || 0) / 1e16;
      if (rank > bestRank) { bestRank = rank; best = doc; }
    }
    return best;
  }

  // ─── Saved answers ──────────────────────────────────────────────────────────

  // Questions every board asks in its own words. Leave out any whose answer
  // depends on a name, such as "have you worked for X before?".
  const INTENTS = [
    ["sponsorship", /\bsponsor/],
    ["authorized", /\b(?:authori[sz]ed|eligible|permitted|legally able|legal right|right) to work\b|\bwork authori[sz]ation\b/],
    ["source", /\b(?:how|where) (?:did |have )?you (?:first )?(?:hear|heard|find|found|learn|learned)\b.*\b(?:about|job|role|position|opportunity|opening|us)\b/],
    ["notice", /\bnotice period\b/],
    ["start", /\b(?:when|earliest|soonest)\b.*\b(?:start|available|join)\b|\b(?:earliest |available )?start date\b/],
    ["pay", /\b(?:salary|compensation|pay)\b.*\b(?:expect\w*|requirements?|desired|range)\b|\b(?:expected|desired|target) (?:base )?(?:salary|compensation|pay)\b/],
    ["relocate", /\brelocat/],
    ["adult", /\b(?:at least|over|older than) (?:18|eighteen)\b|\b18 years\b/],
    ["noncompete", /\bnon ?compete\b/],
  ];
  const intentOf = (norm) => INTENTS.find(([, re]) => re.test(norm))?.[0] || "";

  const COUNTRIES = [
    ["us", /\b(?:united states|usa|u s a?|america)\b|\bthe us\b|\bus (?:citizen|work)/], ["uk", /\b(?:united kingdom|uk|britain)\b/],
    ["canada", /\bcanada\b/], ["india", /\bindia\b/], ["eu", /\b(?:eu|european union)\b/], ["germany", /\bgermany\b/],
    ["france", /\bfrance\b/], ["ireland", /\bireland\b/], ["australia", /\baustralia\b/], ["singapore", /\bsingapore\b/],
    ["netherlands", /\bnetherlands\b/], ["japan", /\bjapan\b/], ["spain", /\bspain\b/], ["mexico", /\bmexico\b/], ["brazil", /\bbrazil\b/],
  ];
  const countriesIn = (norm) => COUNTRIES.filter(([, re]) => re.test(norm)).map(([id]) => id);

  const FILLER = new Set(
    ("the and for are you have been with that this from not was were will can your our their its any all has had did does but what when who how why " +
     "which would could should may might please select question answer about tell us me here there below above into they them than then also " +
     "a an i in of on to at is it be do if or as by we my so up no yes").split(" "),
  );
  const SAME_WORD = { role: "job", position: "job", opportunity: "job", opening: "job", organization: "company", organisation: "company", employer: "company", heard: "hear", working: "work" };
  const contentWords = (norm) => new Set(norm.split(" ").filter((w) => w.length > 1 && !FILLER.has(w)).map((w) => SAME_WORD[w] || w));
  const questionWord = (norm) => {
    const w = norm.match(/\b(?:why|how|when|where|who|what|which)\b/)?.[0] || (/^(?:are|is|do|does|did|have|has|can|could|will|would)\b/.test(norm) ? "yesno" : "");
    return w === "which" ? "what" : w;
  };

  /** How well a saved question matches the one on the form, 0 to 1. */
  function questionScore(saved, asked) {
    if (!saved || !asked) return 0;
    if (saved === asked) return 1;
    // "able to work WITHOUT sponsorship" is the opposite question.
    if (/\bwithout\b/.test(saved) !== /\bwithout\b/.test(asked)) return 0;
    const numbers = (s) => (s.match(/\b\d+\b/g) || []).join();
    if (numbers(saved) !== numbers(asked)) return 0;
    // Authorised to work in the US says nothing about a job in Singapore, and
    // "the country you are applying to" might be either.
    if (countriesIn(saved).join() !== countriesIn(asked).join()) return 0;

    const a = intentOf(saved), b = intentOf(asked);
    if (a || b) return a === b ? 0.9 : 0;

    const qa = questionWord(saved), qb = questionWord(asked);
    if (qa && qb && qa !== qb) return 0;
    const A = contentWords(saved), B = contentWords(asked);
    const shared = [...A].filter((w) => B.has(w)).length;
    // Each side naming something the other doesn't ("Python" / "Java") means
    // they are different questions, however many words they share.
    if (shared < 2 || (shared < A.size && shared < B.size)) return 0;
    const ratio = shared / Math.max(A.size, B.size);
    return ratio >= 0.6 ? ratio * 0.85 : 0;
  }

  /** The saved Q&A doc that answers this question, or null. */
  function savedAnswer(label, docs, site, { exactOnly = false } = {}) {
    const asked = normalize(label);
    const askedLine = normalize(questionLine(label));
    let best = null;
    let bestRank = 0;
    for (const doc of docs || []) {
      const text = doc.templateAnswer?.trim();
      if (!text) continue;
      let score = 0;
      for (const saved of new Set([normalize(doc.question), normalize(doc.title)])) {
        if (!saved) continue;
        if (saved === asked || saved === askedLine) score = 1;
        else if (!exactOnly) score = Math.max(score, questionScore(saved, asked), questionScore(saved, askedLine));
      }
      if (score < 0.5) continue;
      // The same question on another board is still the same question; this
      // board's own wording only breaks ties.
      const rank = score + ((doc.source || "").trim().toLowerCase() === (site || "").toLowerCase() ? 0.01 : 0) + (doc.updatedAt || 0) / 1e16;
      if (rank > bestRank) { bestRank = rank; best = doc; }
    }
    return best;
  }

  // ─── Company-specific answers ───────────────────────────────────────────────

  // "Why do you want to work here?", "Why Ramp?", "What excites you about
  // joining us?": the answer is about one company, so an answer written for
  // another application must not be reused.
  const ABOUT_THE_COMPANY = /\bwhy (?:do you |would you |are you )?(?:want|wish|like|interested|apply|applying|join|joining|us|here|this|our|the company|work)\b|\b(?:excites?|interests?|draws?|attracts?|motivates?) you (?:about|to)\b|\binterest(?:ed)? in (?:working (?:at|for|with) |joining )?(?:us|our|this|the company|the team)\b/;

  const SLUG_HOSTS = [
    [/(?:^|\.)greenhouse\.io$/, (u) => u.searchParams.get("for") || u.pathname.split("/")[1]],
    [/^jobs\.lever\.co$/, (u) => u.pathname.split("/")[1]],
    [/^jobs\.ashbyhq\.com$/, (u) => u.pathname.split("/")[1]],
    [/^(?:apply|jobs)\.workable\.com$/, (u) => u.pathname.split("/")[1]],
    [/^jobs\.smartrecruiters\.com$/, (u) => u.pathname.split("/")[1]],
    [/\.myworkdayjobs\.com$/, (u) => u.hostname.split(".")[0]],
  ];
  const squash = (s) => normalize(s).replace(/\s+/g, "");

  /**
   * Names the hiring company may go by on this page, squashed ("Acme Labs" ->
   * "acmelabs"): the board's company slug and the name in the page title.
   */
  function hiringCompanies({ url, title } = {}) {
    const names = new Set();
    try {
      const u = new URL(url);
      const slug = SLUG_HOSTS.find(([re]) => re.test(u.hostname))?.[1](u);
      if (slug && !/^(?:embed|jobs?|careers?|boards?|en|en-us)$/i.test(slug)) names.add(squash(slug));
    } catch {}
    const t = String(title || "");
    const at = t.match(/\bat\s+(.+?)\s*(?:[|·–—-]|$)/i)?.[1];
    const lead = t.match(/^(.+?)\s+[|·–—-]\s+/)?.[1];
    // "Software Engineer - Remote | Acme" leads with the role, not the company.
    const ROLE = /\b(?:engineer\w*|developer|manager|intern\w*|analyst|designer|scientist|lead|director|associate|specialist|jobs?|careers?|application|apply|remote|hybrid|senior|junior|staff)\b/i;
    for (const name of [at, lead]) if (name && name.split(/\s+/).length <= 4 && !ROLE.test(name)) names.add(squash(name));
    return [...names].filter((n) => n.length >= 3);
  }

  /**
   * True when the text names one of the companies as whole words: "Acme Labs"
   * or "AcmeLabs" for "acmelabs", but not "ramped" for "ramp" or "inbox" for "box".
   */
  function namesCompany(text, companies) {
    const words = normalize(String(text || "").replace(/[’']s\b/gi, "")).split(" ").filter(Boolean); // "Ramp's" names Ramp
    return companies.some((name) => words.some((_, i) => {
      let run = "";
      for (let j = i; j < words.length && run.length < name.length; j++) {
        run += words[j];
        if (run === name) return true;
      }
      return false;
    }));
  }

  /** True when a saved answer can be used for a question about the company on this page. */
  function fitsThisCompany(doc, companies) {
    return companies.length > 0 && namesCompany(`${doc.templateAnswer} ${doc.question} ${doc.title}`, companies);
  }

  /**
   * The answer for a field and where it came from, so the sidebar can show it
   * and let the user change it at its source.
   * @param field {{label: string, kind?: string}}
   * @param ctx {{profile, docs, site, url?, title?}} url and title are the page's,
   *   so an answer about one company isn't reused for another
   * @returns {{text: string, from: "profile"|"saved", doc?: object}|null}
   *   null means "nothing stored, leave it to the user"
   */
  function explain(field, { profile, docs, site, url, title } = {}) {
    const label = field?.label;
    if (!label) return null;
    const clean = (v) => String(v ?? "").trim() || null;
    // A "why us" answer is only reused when it names the company on this page;
    // one written for another company (or a page whose company is unknown) is skipped.
    const asked = normalize(questionLine(label));
    const companies = hiringCompanies({ url, title });
    const aboutCompany = ABOUT_THE_COMPANY.test(asked) ||
      (/\b(?:why|what|how)\b/.test(asked) && namesCompany(asked, companies));
    const saved = (doc) => (doc && (!aboutCompany || fitsThisCompany(doc, companies))
      ? { text: doc.templateAnswer.trim(), from: "saved", doc } : null);
    const exact = () => saved(savedAnswer(label, docs, site, { exactOnly: true }));
    const fromProfile = () => {
      const text = clean(profileAnswer(label, profile));
      return text ? { text, from: "profile" } : null;
    };

    if (isFollowUp(label)) return exact();
    if (IDENTITY_RE.test(questionLine(label))) return fromProfile() || exact();
    // Self-ID: never a loose match ("Gender" must not answer "transgender?"),
    // only the same wording or the same kind of question.
    if (DEMOGRAPHIC_RE.test(label)) return exact() || saved(selfIdSaved(field, docs, site));
    return saved(savedAnswer(label, docs, site)) || fromProfile();
  }

  /** @returns {string|null} the answer text only */
  const resolve = (field, ctx) => explain(field, ctx)?.text ?? null;

  return { resolve, explain, normalize, questionScore, hiringCompanies };
})();

// The service worker loads this file as a module (mcp-bridge.js), where a
// top-level var stays private; the sidebar loads it as a plain script.
globalThis.TailrAnswers ??= TailrAnswers;
