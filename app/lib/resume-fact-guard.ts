import type { Profile } from './profile-model';
import { KEYWORD_CONCEPTS } from './jd-keyword-concepts';
import { guardResumeBulletMetrics, type MetricWarning } from './resume-metric-guard';

// Match common technology aliases as whole terms. Evidence must belong to the
// same role/project, never merely to another entry or the profile skills list.
const technologies = [
  /\bnode(?:\.js|js)?\b/i, /\breact\b/i, /\bnext(?:\.js|js)?\b/i,
  /\btypescript\b/i, /\bjavascript\b/i, /\bpython\b/i, /\bjava\b/i,
  /\bpostgres(?:ql)?\b/i, /\bredis\b/i, /\bdocker\b/i, /\baws\b/i,
  /\bcloudwatch\b/i, /\bopentelemetry\b/i, /\bplaywright\b/i, /\bjest\b/i,
  /\bgithub\s+actions\b/i, /\bci\s*\/\s*cd\b/i, /\blinux\b/i,
  /\bhtml\b/i, /\bcss\b/i, /\bsql\b/i, /\brest(?:ful)?\b/i,
  /\bkafka\b/i, /\bsnowflake\b/i, /\bairflow\b/i, /\bkubernetes\b/i,
  /\bterraform\b/i, /\bgraphql\b/i, /\bcypress\b/i, /\bvue(?:\.js)?\b/i,
];

const functionWords = new Set('a an the and or of for to from in on with by at as per into across through that which its it their this these those was were is are be been being using used use via over each all both before after than then while within without'.split(' '));
const aliases: Record<string, string> = {
  built: 'build', build: 'build', developed: 'build', implemented: 'build', created: 'build',
  added: 'add', add: 'add', wrote: 'write', written: 'write', write: 'write',
  reduced: 'reduce', reducing: 'reduce', cut: 'reduce', cutting: 'reduce', lowered: 'reduce', lowering: 'reduce',
  tested: 'test', testing: 'test', tests: 'test', test: 'test',
  boost: 'improve', boosted: 'improve', boosting: 'improve', led: 'lead',
  milliseconds: 'ms', seconds: 's', minutes: 'min',
  six: '6', five: '5', eight: '8', four: '4', three: '3', two: '2', one: '1',
};
/** Crude suffix folding so "manage", "managed" and "managing" compare equal. */
const stem = (word: string) => word.length <= 3 ? word : word.length === 4 ? word.replace(/(?<![us])s$/, '') : word
  .replace(/ization$/, 'iz').replace(/ation$/, 'at').replace(/uction$/, 'uc').replace(/ment$/, '')
  .replace(/(?<=..)ly$/, '').replace(/ies$/, 'y')
  .replace(/(?:ing|ed|es|e|al|(?<![us])s)$/, '');
export function contentWords(text: string): Set<string> {
  const normalized = text.normalize('NFKC').toLowerCase()
    .replace(/node\.js/g, 'nodejs').replace(/next\.js/g, 'nextjs')
    .replace(/end[‐‑–-]to[‐‑–-]end/g, 'endtoend')
    .replace(/\b\d+(?:[,.]\d+)*(?:\s*[kmb]\b)?/g, ' ');
  return new Set((normalized.match(/[a-z]+/g) ?? []).map(word => aliases[word] ?? word)
    .filter(word => !functionWords.has(word) && !/^\d+$/.test(word)).map(stem));
}

/**
 * Framing words a rewrite may always use: action verbs and plain nouns for
 * what was built. None of them asserts a result, a scale or a responsibility.
 */
const FRAMING = contentWords(`designed engineered delivered shipped developed created built implemented wrote integrated
deployed launched architected configured maintained resolved diagnosed supported enabled powered automated programmed
coded produced prototyped established set up tool tools system systems platform application applications app apps
feature features service services workflow workflows component components solution solutions module modules
interface interfaces web mobile backend frontend full stack software code codebase project projects product products
including such like along alongside both enabling allowing letting so that end development implementation design
deployment integration data process session sessions support work driven`);

/** Irregular past-tense verbs a bullet may open with; regular ones end in -ed. */
const IRREGULAR_VERBS = new Set('built led ran wrote won made grew taught cut set drove shipped held took gave began brought kept found sold spoke rebuilt rewrote'.split(' '));
const startsWithVerb = (text: string) => {
  const first = (text.trim().toLowerCase().match(/^[a-z]+/) ?? [''])[0];
  return first.endsWith('ed') || IRREGULAR_VERBS.has(first);
};

/**
 * Claims a rewrite may only make when the entry itself already makes them:
 * results, scale, ownership and quality words. Being in the job description is
 * not enough, or every rewrite would claim whatever the posting wants.
 */
const CLAIMS = contentWords(`improve improved improving increase increased boost boosted reduce optimize optimized
enhance enhanced accelerate accelerated faster fast speed reliability reliable scalable scalability scale scaled
performance performant latency efficiency efficient revenue sales growth grew conversion engagement retention cost costs
saving savings secure security robust seamless production users customers clients stakeholders stakeholder cross
functional led lead leading manage managed management mentor mentored owned ownership own team teams collaborate
collaborated collaborating partnered partner award awarded winning won first place million thousand hundred percent
quality compliance compliant accessible accessibility enterprise global critical mission large high availability uptime`);

/**
 * What a result measured, and who was in charge. These must come from the
 * bullet being rewritten (ownership may also come from the job title), not
 * just from somewhere in the entry: an entry that cut latency in one bullet
 * and raised throughput in another must not end up cutting latency by the
 * throughput's 40%, and one that led code reviews didn't lead a migration it
 * contributed to.
 */
const MEASURES = contentWords(`throughput latency speed faster slower performance efficiency reliability uptime availability
revenue sales conversion engagement retention cost costs saving savings storage memory bandwidth load`);
const OWNERSHIP = contentWords(`led lead leading owned own ownership managed manage management mentored mentor supervised
supervise directed headed spearheaded architected`);

/** At most this many words per bullet may come only from the job description. */
const JD_WORD_BUDGET = 3;

const digits = (text: string) => new Set((text.normalize('NFKC').replace(/(?<=\d),(?=\d{3})/g, '').match(/(?<![a-z\d.])\d+(?:\.\d+)?/gi) ?? []));
/** "100+ hours" -> 100: {hours}. A rewrite may not attach a number to a different thing. */
function numberUnits(text: string) {
  const units = new Map<string, Set<string>>();
  const clean = text.normalize('NFKC').replace(/(?<=\d),(?=\d{3})/g, '').toLowerCase();
  // Only bare counts ("100+ hours"); "40% through" and "2x peak" have no unit.
  for (const m of clean.matchAll(/(?<![a-z\d.])(\d+(?:\.\d+)?)(\+?\s*%|\+?\s*x\b)?\+?\s*([a-z]+)?/g)) {
    if (m[2]) continue;
    if (!units.has(m[1])) units.set(m[1], new Set());
    const unit = m[3] && !functionWords.has(m[3]) ? stem(aliases[m[3]] ?? m[3]) : '';
    if (unit) units.get(m[1])!.add(unit);
  }
  return units;
}

/**
 * Keeps rewrites honest while letting them move toward the job.
 *
 * Every word in a rewrite must come from the same entry (any of its bullets,
 * its title, its tech), from a small set of neutral framing verbs, or (a few
 * per bullet) from the job description. Skills and result words must already
 * be in the entry. Numbers must match the entry's, and a rewrite may not drop
 * a number its source bullet had. A rejected rewrite falls back to the source
 * bullet. This is a heuristic, not semantic fact checking.
 */
export function guardResumeBulletFacts(
  profile: Pick<Profile, 'experience' | 'projects'>,
  experienceMap: Record<string, string[]>,
  projectMap: Record<string, string[]>,
  jd = '',
): MetricWarning[] {
  const warnings = guardResumeBulletMetrics(profile, experienceMap, projectMap);
  const jdWords = contentWords(jd);
  const jdSkills = KEYWORD_CONCEPTS.filter(concept => !concept.soft && concept.patterns.some(re => jd.search(re) !== -1));
  for (const [kind, entries, map] of [
    ['experience', profile.experience, experienceMap],
    ['project', profile.projects, projectMap],
  ] as const) {
    for (const [id, bullets] of Object.entries(map)) {
      const entry = entries.find(e => e.id === id);
      if (!entry) continue;
      const evidence = [
        ...entry.bullets,
        'tech' in entry ? entry.tech.join(', ') : '',
        'title' in entry ? `${entry.title} ${entry.company}` : '',
        'name' in entry ? entry.name : '',
      ].join(' \n ');
      const entryWords = contentWords(evidence);
      const title = 'title' in entry ? entry.title : '';
      map[id] = alignToSources(bullets, entry.bullets).flatMap((bullet, index) => {
        const source = entry.bullets[index] ?? '';
        if (bullet === source) return [bullet];
        const reason = rejectReason(bullet, source, title, evidence, entryWords, jdWords, jdSkills);
        if (!reason) return [bullet];
        warnings.push({ kind, id, index, reason: `${reason}; preserved original wording.` });
        return source ? [source] : [];
      });
    }
  }
  return warnings;
}

/**
 * A skill named in the rewrite is supported when the entry names it too, or
 * when every word of the phrase is in the entry ("end-to-end tests" from
 * "end-to-end Playwright tests").
 */
function conceptSupported(patterns: RegExp[], bullet: string, evidence: string, entryWords: Set<string>) {
  for (const re of patterns) {
    const hit = bullet.match(new RegExp(re.source, re.flags.replace('g', '')));
    if (!hit) continue;
    if (patterns.some(p => evidence.search(p) !== -1)) return true;
    const words = contentWords(hit[0]);
    return words.size > 0 && [...words].every(word => entryWords.has(word));
  }
  return true;
}

/**
 * Models asked to keep order sometimes don't. Pair each rewrite with the source
 * bullet it shares the most words with, so it is checked against (and replaces)
 * the right one. Brute force: entries have at most a handful of bullets.
 */
function alignToSources(bullets: string[], sources: string[]): string[] {
  const n = Math.min(bullets.length, sources.length);
  if (n < 2 || n > 6) return bullets;
  const words = sources.map(contentWords);
  const overlap = (b: number, s: number) => [...contentWords(bullets[b])].filter(w => words[s].has(w)).length;
  const score = (order: number[]) => order.reduce((sum, s, b) => sum + overlap(b, s), 0);
  const permutations = (items: number[]): number[][] => items.length <= 1 ? [items]
    : items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [x, ...rest]));
  const identity = [...Array(n).keys()];
  const best = permutations(identity).reduce((a, b) => score(b) > score(a) ? b : a, identity);
  const aligned = [...bullets];
  best.forEach((s, b) => { aligned[s] = bullets[b]; });
  return aligned;
}

function rejectReason(bullet: string, source: string, title: string, evidence: string, entryWords: Set<string>,
  jdWords: Set<string>, jdSkills: readonly { patterns: RegExp[] }[]) {
  if (startsWithVerb(source) && !startsWithVerb(bullet)) return 'Rewrite does not start with an action verb';
  if (jdSkills.some(skill => skill.patterns.some(re => source.search(re) !== -1) && !skill.patterns.some(re => bullet.search(re) !== -1))) {
    return 'Rewrite dropped a skill the job asks for';
  }
  if (technologies.some(term => term.test(bullet) && !term.test(evidence)) ||
      KEYWORD_CONCEPTS.some(concept => !conceptSupported(concept.patterns, bullet, evidence, entryWords))) {
    return 'Technology or skill not supported by this profile entry';
  }
  const kept = digits(bullet);
  if ([...digits(source)].some(number => !kept.has(number))) return 'Rewrite dropped a number from the original';
  const own = digits(source);
  if ([...kept].some(number => !own.has(number))) return 'Rewrite took a number from a different bullet';
  const sourceWords = contentWords(source);
  const titleWords = contentWords(title);
  const words = contentWords(bullet);
  if ([...words].some(word => MEASURES.has(word) && !sourceWords.has(word))) return 'Rewrite changed what a result measures';
  if ([...words].some(word => OWNERSHIP.has(word) && !sourceWords.has(word) && !titleWords.has(word))) {
    return 'Rewrite claims ownership the original bullet does not';
  }
  const sourceUnits = numberUnits(evidence);
  for (const [number, units] of numberUnits(bullet)) {
    const allowed = sourceUnits.get(number);
    if (allowed?.size && [...units].some(unit => !allowed.has(unit))) return 'Rewrite changed what a number measures';
  }
  let fromJd = 0;
  for (const word of contentWords(bullet)) {
    if (entryWords.has(word) || (FRAMING.has(word) && !CLAIMS.has(word))) continue;
    if (CLAIMS.has(word) || !jdWords.has(word) || ++fromJd > JD_WORD_BUDGET) return 'Unsupported detail in rewritten bullet';
  }
  return '';
}
