/**
 * Deterministic clean-up for generated application answers: the tells that
 * make text read as machine-written even when the facts are right.
 */

// Closing lines that grade the candidate instead of saying something.
const SELF_ASSESSMENT = /^(?:this|that|it|the (?:project|experience|work))\b[^.]*\b(?:demonstrat|showcas|highlight|reflect|underscore|illustrat|reinforc|prov(?:es|ed)|speaks to|is a testament)/i;
const EXACTLY = /^(?:that|this)(?:['’]s| is) (?:exactly|precisely) (?:the|what|why|how)\b/i;
const KIND_OF = /^(?:that|this)(?:['’]s| is) (?:the (?:kind|sort|type) of|what I (?:want|love|enjoy|focus on))\b/i;
const SUMMING_UP = /^(?:ultimately|in (?:short|summary|conclusion)|overall|all in all)\b/i;
const BOTH_SHOW = /^(?:both|these|those|all)(?: (?:of )?(?:these|those|the|my))?(?: \w+)? (?:show|prove|demonstrate|taught|reflect|highlight)/i;
const isFiller = (sentence: string) => [SELF_ASSESSMENT, EXACTLY, KIND_OF, SUMMING_UP, BOTH_SHOW].some((re) => re.test(sentence.trim()));

// Stock phrases with a plain replacement that keeps the sentence grammatical.
const PLAIN: [RegExp, string][] = [
  [/\baligns? (?:perfectly|closely|directly|well|strongly) with\b/gi, "fits"],
  [/\bperfectly aligns? with\b/gi, "fits"],
  [/\baligns? with\b/gi, "fits"],
  [/\b(?:deeply |really |strongly )?resonates? with\b/gi, "appeals to"],
  [/\b(?:really |so |very |genuinely )?(?:excited|passionate|thrilled) (?:about|by)\b/gi, "interested in"],
  [/\b(?:really |so |very |genuinely )?(?:excited|thrilled) to\b/gi, "keen to"],
  [/\b(?:utiliz|leverag)(e|es|ed|ing)\b/gi, "us$1"],
  [/\bspearhead(ed|ing|s)?\b/gi, "led"],
  [/\bseamless(?:ly)?\s+/gi, ""],
  [/\brobust\s+/gi, ""],
  // Intensifiers that sound earnest and add nothing ("systems people actually depend on").
  [/\b(?:actually|genuinely|truly) (?=[a-z])/g, ""],
];

/**
 * Sentences with their trailing space. A sentence ends only at . ! or ?
 * followed by a space or the end, so "Next.js", "Node.js" and "3.5" stay whole
 * (an older pattern dropped everything before such a dot).
 */
export const sentencesOf = (text: string) => text.match(/[\s\S]*?[.!?]+["”’)]*(?:\s+|$)|[\s\S]+$/g) ?? [text];

/** Removes em dashes, stock phrases and closing filler sentences. */
export function polishAnswer(answer: string): string {
  let text = (answer ?? "").trim();
  if (!text) return text;
  // An em dash (or a spaced en dash) between words becomes a comma; ranges like 10–15 keep theirs.
  text = text.replace(/\s*—\s*/g, ", ").replace(/\s+–\s+/g, ", ").replace(/,\s*,/g, ",");
  for (const [re, plain] of PLAIN) text = text.replace(re, plain);
  // Filler says nothing wherever it sits; the first sentence stays so the answer keeps its opening.
  const body = sentencesOf(text).filter((s, i) => i === 0 || !isFiller(s)).join("").trim();
  return body.length >= 40 ? body : text;
}

/** A sentence that makes an answer read as generated, and what to do about it. */
export type WritingTell = { sentence: string; problem: string };

const FRAMING_OPENER = /^(?:one thing|something|what) (?:that )?my (?:resume|résumé|cv)\b|^(?:one thing|something) (?:I've|I have|I) (?:learned|realized|noticed)\b|^I(?:'ve| have) always been\b|^(?:when it comes to|as a (?:student|developer|engineer)),?\b/i;
const TRAIT = /\bI (?:tend to|usually|generally|always|often|naturally) (?:favor|prefer|start|gravitate|approach|value|enjoy|pick|like|care|gravitate|thrive|lean)\b|\bI(?:['’]m| am) (?:someone|the (?:kind|type|sort) of (?:person|engineer|developer|builder)|a person) (?:who|that)\b|\bI have a hard time (?:walking away|letting go|leaving|stopping)\b|\bI (?:favor|prefer|value) [^.]*\bover\b/i;
const CONTRAST = /\b(?:instead of|rather than)\b|\bnot (?:just|only|simply) [^.]*?\bbut\b|\b(?:wasn['’]t|isn['’]t|was not|is not) (?:just |only |really )?about\b/i;
const AWARD = /\b(?:won|placed|took|earned|winning) (?:1st|2nd|3rd|first|second|third|top|the top|best)\b|\b(?:1st|2nd|3rd|first|second|third) place\b|\bbest use of\b/i;
const ASKS_ABOUT_AWARDS = /\b(?:award|recogni|honou?r|achievement|accomplish|proud)/i;
const GROWTH_CLOSER = /\b(?:where|so|in which) I can (?:learn|grow|develop|contribute|keep learning)\b|\b(?:learn|grow) (?:from|alongside) (?:experienced|senior|talented)\b|\bgrow as an? (?:engineer|developer|person)\b|\bmake an? (?:real |meaningful |lasting )?(?:impact|difference)\b/i;
const EMPTY = /\breal[- ]world (?:impact|problems)\b|\breal problems\b|\b(?:systems|tools|software) (?:that )?people (?:can )?(?:depend|rely) on\b|\bat the intersection of\b|\bdeeply\b|\bthrive\b|\bpassionate\b/i;
// Numbers that are results, not "1st", years or names like S3 and p95.
const RESULT_NUMBER = /(?<![A-Za-z\d.])\$?\d(?:[\d,]*\d)?(?:\.\d+)?(?!\d)(?!st\b|nd\b|rd\b|th\b)%?\+?/g;
const resultNumbers = (text: string) => (text.match(RESULT_NUMBER) ?? []).filter((n) => !/^(?:19|20)\d\d$/.test(n));

/**
 * Sentences that make a piece of writing read as AI-generated, even when every
 * fact is right: a framing opener, stated traits, repeated "X instead of Y"
 * contrasts, award name-drops, stacked numbers, a growth-and-impact ending, or
 * earnest filler. The model is asked to fix them; nothing here is cut.
 */
export function writingTells(text: string, options: { question?: string; maxNumbers?: number } = {}): WritingTell[] {
  const sentences = text.split(/\n\s*\n/).flatMap((p) => sentencesOf(p.trim())).map((s) => s.trim()).filter(Boolean);
  const tells: WritingTell[] = [];
  const awardsAsked = ASKS_ABOUT_AWARDS.test(options.question ?? "");
  let contrasts = 0;
  sentences.forEach((sentence, i) => {
    const problems: string[] = [];
    if (i === 0 && FRAMING_OPENER.test(sentence)) problems.push("a framing opener; start with the substance");
    if (TRAIT.test(sentence)) problems.push("states a trait instead of showing it; replace it with what the candidate did in a specific moment, or cut it");
    if (CONTRAST.test(sentence) && ++contrasts > 1) problems.push("another \"X instead of Y\" contrast; say it directly");
    if (!awardsAsked && AWARD.test(sentence)) problems.push("drops an award mid-sentence like a résumé line; leave it out unless it matters to the story");
    if (resultNumbers(sentence).length >= 2) problems.push("stacks numbers; keep the one that matters");
    if (i === sentences.length - 1 && GROWTH_CLOSER.test(sentence)) problems.push("ends on a generic growth or impact line; end on something specific to the candidate, or just stop");
    if (EMPTY.test(sentence)) problems.push("earnest phrasing that says nothing; be specific");
    if (problems.length) tells.push({ sentence, problem: problems.join("; ") });
  });
  const total = resultNumbers(text).length;
  const max = options.maxNumbers ?? 2;
  if (total > max) tells.push({ sentence: "", problem: `${total} numbers in total; keep only the ${max === 2 ? "one or two" : `${max}`} that matter most and let the story carry the rest` });
  return tells;
}
