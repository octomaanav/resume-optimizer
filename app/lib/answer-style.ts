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
