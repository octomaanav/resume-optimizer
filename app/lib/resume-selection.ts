import type { Profile } from './profile-model';
import { relevantJdText, segmentJd } from './jd-sections';
import { extractJdKeywordsDeterministic } from './jd-keyword-extract';
import { findConcept } from './jd-keyword-concepts';
import { TAILORED_EXPERIENCE_COUNT, TAILORED_PROJECT_COUNT } from './constants';

const normalize = (text: string) => text.toLowerCase()
  .replace(/node\.js/g, 'nodejs').replace(/next\.js/g, 'nextjs')
  .replace(/ci\s*\/\s*cd/g, 'cicd').replace(/accessibility/g, 'accessible')
  .replace(/\bpostgres\b/g, 'postgresql').replace(/[^a-z0-9+#]+/g, ' ').trim();
/** Known skills match under any spelling; free-form requirements match literally. */
const contains = (text: string, term: string) =>
  findConcept(term)?.patterns.some(re => text.search(re) !== -1) ||
  (` ${normalize(text)} `).includes(` ${normalize(term)} `);
/** The given job terms that this text shows, in their original order. */
export const termsShownIn = (text: string, terms: string[]) => terms.filter(term => contains(text, term));
const canonical = (term: string) => findConcept(term)?.label ?? normalize(term);

// Words every posting uses; they say nothing about which entry fits.
const GENERIC = new Set(`a about above across after again against all also am an and any are as at be because been before being
below between both but by can could did do does doing during each etc few for from further had has have having he her here
hers him his how i if in into is it its itself just like may me might more most must my no nor not now of off on once only
or other our ours out over own per plus same she should so some such than that the their them then there these they this
those through to too under until up upon us very was we were what when where which while who whom why will with within
without would you your yours ability able applicant applicants apply candidate candidates company degree equivalent
etc experience experiences familiarity familiar field help ideal including job join knowledge looking new opportunity
preferred plus position qualifications related relevant required requirement requirements responsibilities role
skill skills strong team teams understanding using work working world year years day days well best great good
including include includes one two three four five within across make makes making want get gets take takes use used
ensure ensuring across ability excellent proven demonstrated solid deep high level`.split(/\s+/));

const stem = (word: string) => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, '') : word;
const words = (text: string) => (text.normalize('NFKC').toLowerCase().match(/[a-z][a-z+#]{2,}/g) ?? [])
  .filter(word => !GENERIC.has(word)).map(stem);

/** Headings of the part of a posting that lists what the candidate must have. */
const REQUIRED_HEADING = new RegExp('^(?:(?:required|minimum|basic)\\s+)?(?:qualifications|requirements|skills)\\b|' +
  "^(?:what you(?:'ll| will)? bring|what you(?:'ll| will)? need|what we(?:'re| are)? looking for|who you are|about you|you have|you bring|you are|must[- ]haves?|your background|your experience)\\b");

/**
 * Postings that ask for products shipped to real users ("ship", "launched",
 * "user-facing", "real customers") value an entry that shows it: deployed,
 * launched or in production, or used by a stated number of people.
 */
const ASKS_FOR_SHIPPING = /\b(?:ship(?:ped|ping)?|launch(?:ed|ing)?|user[- ]facing|real (?:users|customers)|in production|production[- ]grade|end[- ]to[- ]end)\b/i;
const SHIPPED_EVIDENCE = [
  /\b(?:deployed|launched|shipped|released|in production|production)\b/i,
  /\b(?:serv(?:ing|ed|es)|used by|adopted by)\s+[\d,]+\+?\s*(?:k\s+)?(?:\w+\s+)?(?:users|students|customers|clients|participants|people|businesses|members|teams|merchants|developers)\b/i,
  // "for 1,000+ users": only people who use a product, not "uptime for 300 students".
  /\bfor\s+[\d,]+\+?\s*(?:k\s+)?(?:active\s+)?(?:users|customers|merchants|businesses)\b/i,
];
/** "Strong CS fundamentals" is shown by the subjects themselves, not the phrase. */
const ASKS_FOR_FUNDAMENTALS = /\b(?:cs|computer science) fundamentals\b|\bdata structures\b|\balgorithms\b/i;
const FUNDAMENTALS_EVIDENCE = /\b(?:data structures|algorithms?|operating systems|computer architecture|compilers|distributed systems|concurrency)\b/i;
const shipsToUsers = (text: string) => SHIPPED_EVIDENCE.filter((re) => re.test(text)).length;

type Entry = { id: string; bullets: string[]; tech?: string[]; title?: string; company?: string; name?: string };

export type JdRanking = {
  experienceIds: string[];
  projectIds: string[];
  /** JD skills each entry's own text shows, most important first. */
  supportedTerms: Record<string, string[]>;
};

/**
 * Picks the entries whose own text best covers the job.
 *
 * Scores come from three signals, strongest first: skills from the required
 * section, skills anywhere else in the job's requirement-bearing sections, and
 * plain word overlap weighted by rarity (so a sales or design posting with no
 * listed tech still ranks entries). Each pick favours entries that cover
 * required skills not yet covered, so the resume shows breadth rather than four
 * entries proving the same thing. Ties go to the model's order, then recency.
 */
export function rankEntriesForJd(profile: Pick<Profile, 'experience' | 'projects'>, jd: string,
  modelExperienceIds: string[] = [], modelProjectIds: string[] = [],
  counts = { experience: TAILORED_EXPERIENCE_COUNT, projects: TAILORED_PROJECT_COUNT }): JdRanking {
  const requiredText = segmentJd(jd).filter(section => REQUIRED_HEADING.test(section.heading))
    .map(section => section.body).join('\n');
  const conciseTerms = requiredText.split('\n').flatMap(line => {
    const match = line.match(/^\s*[-*•]\s+(.+?)\s*$/);
    return match && match[1].length <= 40 && match[1].split(/\s+/).length <= 4 ? [match[1]] : [];
  });
  const required = requiredText
    ? [...new Set([...extractJdKeywordsDeterministic(requiredText), ...conciseTerms].map(canonical))].filter(Boolean)
    : [];
  const other = extractJdKeywordsDeterministic(jd).map(canonical).filter(term => !required.includes(term));
  const title = jd.split('\n').find(line => line.trim()) || '';
  const primary = extractJdKeywordsDeterministic(title).map(canonical);

  const jdText = relevantJdText(jd);
  const wantsShipped = ASKS_FOR_SHIPPING.test(jdText);
  const wantsFundamentals = ASKS_FOR_FUNDAMENTALS.test(jdText);
  const jdWords = new Map<string, number>();
  for (const word of words(jdText)) jdWords.set(word, (jdWords.get(word) ?? 0) + 1);

  const all: Entry[] = [...profile.experience, ...profile.projects];
  const evidenceOf = (entry: Entry) => [entry.title, entry.name, ...entry.bullets, ...(entry.tech ?? [])].filter(Boolean).join(' \n ');
  const entryWords = new Map(all.map(entry => [entry.id, new Set(words(evidenceOf(entry)))]));
  const df = (word: string) => all.filter(entry => entryWords.get(entry.id)!.has(word)).length;
  const idf = new Map([...jdWords.keys()].map(word => [word, Math.log(1 + all.length / Math.max(1, df(word)))]));

  const supportedTerms: Record<string, string[]> = {};
  const covered = new Set<string>();
  const candidatesFor = (entries: Entry[]) => entries.map((entry, order) => {
    const evidence = evidenceOf(entry);
    const requiredHits = required.filter(term => contains(evidence, term));
    const otherHits = other.filter(term => contains(evidence, term));
    const lexical = [...entryWords.get(entry.id)!].filter(word => jdWords.has(word))
      .reduce((sum, word) => sum + idf.get(word)! * Math.min(jdWords.get(word)!, 3), 0);
    supportedTerms[entry.id] = [...new Set([...primary.filter(term => contains(evidence, term)), ...requiredHits, ...otherHits])];
    return { id: entry.id, order, requiredHits, otherHits, lexical,
      shipped: wantsShipped ? shipsToUsers(evidence) : 0,
      fundamentals: wantsFundamentals && FUNDAMENTALS_EVIDENCE.test(evidence) ? 1 : 0,
      primary: primary.filter(term => contains(evidence, term)).length };
  });

  function pick(entries: Entry[], modelIds: string[], count: number) {
    const candidates = candidatesFor(entries);
    const rank = (id: string, order: number) => modelIds.includes(id) ? modelIds.indexOf(id) : modelIds.length + order;
    const score = (entry: typeof candidates[number]) => entry.primary * 6 +
      entry.requiredHits.length * 4 + entry.requiredHits.filter(term => !covered.has(term)).length * 3 +
      entry.otherHits.length * 1.5 + entry.shipped * 2 + entry.fundamentals * 2 + entry.lexical * 0.15;
    // Nothing in the job matched anything: keep the model's (or recency) order.
    if (candidates.every(entry => score(entry) === 0)) {
      return [...candidates].sort((a, b) => rank(a.id, a.order) - rank(b.id, b.order)).slice(0, count).map(entry => entry.id);
    }
    const chosen: string[] = [];
    while (chosen.length < Math.min(count, candidates.length)) {
      const remaining = candidates.filter(entry => !chosen.includes(entry.id));
      remaining.sort((a, b) => score(b) - score(a) || rank(a.id, a.order) - rank(b.id, b.order));
      const best = remaining[0]; chosen.push(best.id); best.requiredHits.forEach(term => covered.add(term));
    }
    return chosen;
  }
  return {
    experienceIds: pick(profile.experience, modelExperienceIds, counts.experience),
    projectIds: pick(profile.projects, modelProjectIds, counts.projects),
    supportedTerms,
  };
}

/** Re-ranks the model's picks against the job's evidence; see rankEntriesForJd. */
export function selectByRequiredEvidence(profile: Pick<Profile, 'experience' | 'projects'>,
  jd: string, modelExperienceIds: string[], modelProjectIds: string[]) {
  const { experienceIds, projectIds } = rankEntriesForJd(profile, jd, modelExperienceIds, modelProjectIds);
  return { experienceIds, projectIds };
}
