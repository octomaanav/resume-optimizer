import { extractJdKeywordsDeterministic } from './jd-keyword-extract';
import { termsShownIn } from './resume-selection';
import { contentWords } from './resume-fact-guard';

/** Every string anywhere in the value, one per line. */
export function flattenText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(flattenText).join('\n');
  if (value && typeof value === 'object') return Object.values(value).map(flattenText).join('\n');
  return '';
}

const numberCore = (token: string) => token.replace(/[$,+]/g, '').replace(/\.0+$/, '').toLowerCase();
// Not part of a name like p95, S3 or ESP32.
const NUMBER = /(?<![A-Za-z\d])\$?\d[\d,]*(?:\.\d+)?/g;
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map(numberCore);
// Every result shares these, so they say nothing about which result a number is.
const RESULT_VERBS = contentWords(`i my me we our reduced improved increased decreased boosted built added wrote tested
lowered cut saved shortened accelerated grew raised scaled sped achieved delivered developed created designed led
managed drove made helped enabled over more than about nearly almost up down`);
// Quantities written out ("about two weeks", "thousands of hours"). "one" is
// left alone: it is a pronoun far more often than a count.
const NUMBER_WORDS: Record<string, string> = {
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', fifteen: '15', twenty: '20', thirty: '30', forty: '40', fifty: '50',
  hundred: '100', hundreds: '', thousand: '1000', thousands: '', million: '', millions: '', dozen: '12', dozens: '',
};
const QUANTITY = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\s+(minutes?|hours?|days?|weeks?|months?|years?|times|people|users|students|teams|members|engineers|developers|participants|customers|requests|of)\\b`, 'gi');

/** Written-out quantities the candidate's material never states, e.g. "two weeks" with no such line. */
function unsupportedQuantities(claim: string, evidence: string): string[] {
  const lower = evidence.toLowerCase();
  return [...claim.matchAll(QUANTITY)].filter(m => {
    const [word, unit] = [m[1].toLowerCase(), m[2].toLowerCase()];
    const digits = NUMBER_WORDS[word];
    const unitStem = unit.replace(/s$/, '');
    return !(new RegExp(`\\b${word}\\s+${unitStem}`).test(lower) || (digits && new RegExp(`\\b${digits}\\+?\\s+${unitStem}`).test(lower)));
  }).map(m => m[0]);
}

/** Words either side of a number that must echo the line it came from. */
const NUMBER_WINDOW = 7;

// Words naming the job, not the candidate: "your need for Kafka" is fine. The
// span runs from "you/your" until the candidate starts talking about themself.
const ABOUT_THE_JOB = /\b(?:[Yy]ou(?:r|'re)?|the (?:need|needs|role|position|requirements?)|this (?:role|position))\b(?:(?!\b(?:I|I'(?:ve|m|d)|[Mm]y|[Mm]e)\b).)*/g;
// "I'm keen to learn Kafka" is honest, not a claim.
const LEARNING = /\b(?:learn|learning|pick up|grow into|eager to (?:build|develop|deepen)|excited to (?:build|develop|deepen))\b/i;

export const sentencesOf = (paragraph: string) => paragraph.split(/(?<=[.!?])\s+(?=["“A-Z])/);

/** What a sentence says about the candidate, with the job's own words removed. */
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const claimText = (sentence: string, company: string) => {
  if (LEARNING.test(sentence)) return '';
  const aboutCompany = company.trim()
    ? new RegExp(`${escapeRe(company.trim())}(?:['’]s?)?(?:(?!\\b(?:I|I'(?:ve|m|d)|[Mm]y|[Mm]e)\\b).)*`, 'gi')
    : null;
  const withoutJob = sentence.replace(ABOUT_THE_JOB, ' ');
  return aboutCompany ? withoutJob.replace(aboutCompany, ' ') : withoutJob;
};

export type LetterClaim = { sentence: string; skills: string[]; numbers: string[] };

/** A job or project, by the names a letter would call it and its own text. */
export type LetterEntry = { names: string[]; text: string };

const mentions = (sentence: string, name: string) =>
  name.trim().length > 1 && new RegExp(`(?<![\\w])${escapeRe(name.trim())}(?![\\w])`, 'i').test(sentence);

/** Each number with the words of the lines that state it. */
function numberContextsOf(text: string) {
  const contexts = new Map<string, Set<string>[]>();
  for (const line of text.split('\n')) {
    for (const n of new Set(numbersIn(line))) contexts.set(n, [...(contexts.get(n) ?? []), contentWords(line)]);
  }
  return contexts;
}

/**
 * Sentences that say the candidate has a skill or a number none of their own
 * material (profile, base letter, notes) shows. When a sentence names a job or
 * project, its skills and numbers must come from that entry, so a real fact
 * can't be pinned on the wrong one ("At UB Hacking I cut latency 40%" when the
 * 40% was at Mimeo). Words about the job, the team or the hiring company
 * ("your need for Kafka") are not claims.
 */
export function unsupportedLetterClaims(letter: string, jd: string, sources: string, entries: LetterEntry[] = [], company = ''): LetterClaim[] {
  const jobSkills = extractJdKeywordsDeterministic(jd);
  const allContexts = numberContextsOf(sources);
  // "cut costs by 60%" can't become "cut latency by 60%": the words around a
  // number must echo a line that states it.
  const supported = (contexts: Map<string, Set<string>[]>, n: string, near: Set<string>) =>
    (contexts.get(n) ?? []).some(line => [...near].some(word => !RESULT_VERBS.has(word) && line.has(word)));
  const claims: LetterClaim[] = [];
  for (const paragraph of letter.split(/\n\s*\n/)) {
    for (const sentence of sentencesOf(paragraph.trim())) {
      const claim = claimText(sentence, company);
      if (!claim.trim()) continue;
      const named = entries.filter(e => e.names.some(n => mentions(sentence, n)));
      // What the sentence may draw on: the named entries (plus notes that name
      // them), or everything the candidate wrote.
      const evidence = named.length
        ? [...named.map(e => e.text), ...sources.split('\n').filter(line => named.some(e => e.names.some(n => mentions(line, n))))].join('\n')
        : sources;
      const contexts = named.length ? numberContextsOf(evidence) : allContexts;
      const candidates = [...new Set([...jobSkills, ...extractJdKeywordsDeterministic(claim)])];
      const skills = termsShownIn(claim, candidates.filter(skill => !termsShownIn(evidence, [skill]).length));
      const numbers = [...claim.matchAll(NUMBER)].filter(m => {
        const near = claim.slice(0, m.index).split(/\s+/).slice(-NUMBER_WINDOW)
          .concat(claim.slice(m.index + m[0].length).split(/\s+/).slice(0, NUMBER_WINDOW + 1)).join(' ');
        return !supported(contexts, numberCore(m[0]), contentWords(near));
      }).map(m => m[0]).concat(unsupportedQuantities(claim, evidence));
      if (skills.length || numbers.length) claims.push({ sentence, skills, numbers });
    }
  }
  return claims;
}

/** The letter without the given sentences; paragraphs left empty go too. */
export function dropSentences(letter: string, drop: string[]): string {
  const gone = new Set(drop);
  if (!gone.size) return letter.trim();
  return letter.split(/\n\s*\n/)
    .map(paragraph => {
      const sentences = sentencesOf(paragraph.trim());
      const kept = sentences.filter(s => !gone.has(s));
      return (kept.length === sentences.length ? paragraph : kept.join(' ')).trim();
    })
    .filter(Boolean)
    .join('\n\n');
}

const NOT_A_NAME = /^(?:the|us|you|your|our|this|role|team|position|job|company|we|it)\b/i;

/** The hiring company, when the posting states it plainly. */
export function companyFromJd(jd: string): string {
  const clean = (name: string) => name.replace(/\s*\(.*$/, '').replace(/[.,:;]+$/, '').trim();
  const labelled = jd.match(/^\s*company(?:\s+name)?\s*:\s*(.+)$/im)?.[1];
  if (labelled) return clean(labelled);
  for (const re of [/^[ \t]*[Aa]bout[ \t]+([A-Z][\w&.'-]*(?:[ \t]+[A-Z][\w&.'-]*){0,3})[ \t]*:?[ \t]*$/m,
    /\b(?:At|Join)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,2}),/]) {
    const name = jd.match(re)?.[1];
    if (name && !NOT_A_NAME.test(name)) return clean(name);
  }
  return '';
}

const PLACEHOLDER = /\[(?:your |the |hiring )?(name|company(?: name)?|email(?: address)?|phone(?: number)?|address|date|position|role|job title|hiring manager(?:'s name)?)\]|\bCOMPANY_NAME\b/gi;

/**
 * Fills or removes template placeholders and makes sure the letter ends with
 * the candidate's name, which small models often leave off.
 */
export function finishLetter(letter: string, name: string, company: string): string {
  let out = letter.replace(PLACEHOLDER, (match, field?: string) => {
    const key = (field ?? 'company').toLowerCase();
    if (key === 'name') return name;
    if (key.startsWith('company')) return company || 'your company';
    if (key.startsWith('hiring manager')) return 'Hiring Team';
    return '';
  });
  // Lines that held only a removed placeholder (email, phone…).
  out = out.split('\n').filter(line => !/^\s*[,|·•-]?\s*$/.test(line) || line === '').join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  // "…systems. Sincerely,\nName" → its own paragraph.
  out = out.replace(/([.!?])[ \t]*\n?[ \t]*((?:Sincerely|Best regards|Kind regards|Regards|Best|Respectfully),?[ \t]*\n)/, '$1\n\n$2');
  if (!name.trim()) return out;
  const tail = out.split('\n').slice(-3).join('\n').toLowerCase();
  if (tail.includes(name.trim().toLowerCase())) return out;
  return /(?:sincerely|regards|best|thank you|thanks|respectfully),?\s*$/i.test(out)
    ? `${out}\n${name.trim()}`
    : `${out}\n\nSincerely,\n${name.trim()}`;
}
