/**
 * Instructions for writing a cover letter, and the checks that catch the
 * habits that make a letter read as generated. The data blocks (CANDIDATE,
 * RELEVANT WORK, NOTES, JOB DESCRIPTION, BASE LETTER, REQUEST) are added by
 * buildCoverLetterPrompt in the generate route; edit the wording here.
 */
import { segmentJd } from "./jd-sections";
import { sentencesOf, writingTells } from "./answer-style";

export const COVER_LETTER_INSTRUCTIONS = `You write cover letters on behalf of a candidate. Your goal is a short letter a hiring manager reads to the end because it sounds like a specific person explaining why this job makes sense for them, not a résumé rewritten as paragraphs.

Instructions
1. Read the JOB DESCRIPTION and decide what the team mainly needs: the one or two problems this person would spend their time on.
2. From RELEVANT WORK, pick the one or two experiences that best match those needs. Relevance beats impressiveness. Leave everything else out; the résumé already lists it.
3. Tell each chosen experience as a short story: the problem or situation, what the candidate personally did or decided, and what came of it. Context first, then at most one or two numbers that matter. Never list tools or stack a row of metrics.
4. Use NOTES for the candidate's real motivations, opinions and way of working. Their own words and reasons are the best material for the opening and the "why this job" part.
5. Say why this role or team appeals, using something the JOB DESCRIPTION actually says about the work or product. If it gives nothing specific, keep that part short and about the kind of work. Never invent admiration, history with the company, or reasons the candidate never gave.
6. Never invent skills, responsibilities, numbers, outcomes, motivations or experiences. Job requirements are not evidence that the candidate has them. If the job wants something the candidate lacks, either leave it out or say plainly they'd be learning it.
7. Write in first person, plain and direct. Vary sentence length, use contractions, and let each paragraph follow from the last. It should sound like a thoughtful person talking, not marketing copy.
8. If a BASE LETTER is given, keep its voice and anything still true for this job; rework the rest.
9. Shape: a salutation; an opening of 2–3 sentences that says who the candidate is and what draws them to this role (not "I am applying for…"); one or two body paragraphs with the stories; a closing of 1–2 plain sentences; then the sign-off. 200–320 words in total. No headings, no bullet points.

Avoid
- Résumé bullets disguised as paragraphs, keyword stuffing and lists of technologies.
- Sentences that grade the candidate: "This demonstrates…", "Both projects show…", "These experiences have prepared me…".
- Stating traits instead of showing them: "I tend to favor…", "I'm someone who…", "I have a hard time walking away from problems".
- The "X instead of Y" / "not just X, but Y" / "it wasn't about X, it was about Y" construction more than once, and award names dropped mid-sentence.
- Endings about growth or impact ("…where I can learn from experienced engineers", "…make a real impact") and earnest filler ("actually", "genuinely", "real problems", "systems people depend on").
- Generic enthusiasm or company flattery: "I've long admired", "I'm thrilled", "passionate about", "aligns with my values".
- Responding to the posting's hiring-process, legal, AI-screening or benefits text. It is not about the job.
- Em dashes, rhetorical questions, corporate jargon, and phrases like "I am confident that", "track record", "leverage", "I thrive", "at the intersection of", "I look forward to discussing".
- Placeholders such as [Company] or [Hiring Manager].

Before responding, silently check that every fact comes from the candidate's material, that the stories fit what this job needs, and that the letter reads naturally out loud.`;

/** How a letter must come back; added by code so a custom prompt can't break parsing. */
export const COVER_LETTER_OUTPUT_FORMAT = `Return only valid JSON, no Markdown fences or commentary:
{ "title": string, "companyName": string, "outputMarkdown": string }
title is a short label such as "Cover letter – <company> <role>"; companyName is the hiring company or an empty string; outputMarkdown is the whole letter, paragraphs separated by blank lines.`;

// Paragraphs about how applications are processed, not about the job.
const HIRING_BOILERPLATE = [
  /\b(?:AI|artificial intelligence|automated (?:tools?|systems?)|machine learning)\b[^.]*\b(?:review|screen|evaluat|assess|summari[sz]|process|rank)\w*\b[^.]*\b(?:applica|candidat|resum|résumé|submission)/i,
  /\b(?:applica|candidat|resum|résumé|submission)\w*\b[^.]*\b(?:reviewed|screened|evaluated|summari[sz]ed|processed) (?:by|using|with) (?:AI|artificial intelligence|automated)/i,
  /\bequal (?:employment )?opportunity\b|\bwithout regard to (?:race|sex|gender|age)\b|\b(?:race|color|religion|sex|national origin)\b[^.]*\b(?:disability|veteran)/i,
  /\breasonable accommodations?\b/i,
  /\b(?:E-?Verify|background check|pay transparency|salary range|base pay|compensation range|401\(?k\)?|paid time off|PTO|health,? dental)/i,
  /\bwe (?:do not|don't) accept (?:unsolicited|agency)\b|\brecruit(?:ing|ment) (?:agencies|fraud|scam)/i,
  /\bprivacy (?:notice|policy)\b|\bpersonal (?:data|information) (?:we collect|will be)/i,
];

const LEGAL_HEADING = /^(?:equal (?:employment )?opportunity|eeo\b|(?:diversity|inclusion|belonging)\b|(?:legal|disclosure|disclaimer|privacy|notice)\b|(?:how to|the) apply|(?:our )?(?:application|interview|hiring) process|(?:use of )?(?:ai|artificial intelligence)\b|benefits|perks|compensation|salary|pay\b|what we offer|e-?verify)/;

/**
 * The posting as a letter needs it: the job and the company, without legal,
 * benefits, hiring-process or AI-screening text. Unlike answers, the company
 * blurb stays, since it is what a "why this team" sentence can honestly use.
 */
export function jdForLetter(jd: string, limit: number): string {
  const sections = segmentJd(jd).filter((s) => !LEGAL_HEADING.test(s.heading));
  const kept = sections
    .map((s) => [s.heading, s.body.split(/\n\s*\n/).filter((para) => !HIRING_BOILERPLATE.some((re) => re.test(para))).join("\n\n")]
      .filter(Boolean).join("\n").trim())
    .filter(Boolean).join("\n\n").trim();
  return (kept || jd).slice(0, limit);
}

/** A letter problem the model is asked to fix in its revision. */
export type LetterStyleProblem = { sentence: string; problem: string };

const NUMBER = /(?<![A-Za-z\d])\$?\d[\d,]*(?:\.\d+)?%?\+?/g;
const GENERIC_OPENING = /^(?:I am|I'm) (?:writing to |excited to |pleased to )?(?:apply|applying|express)\b|\bthe open (?:position|role)\b/i;
const DANGLING = /^(?:I also|I've also|I have also|Also|Additionally|Furthermore|Moreover|In addition)\b/;
const GRADING = /^(?:both|these|those|all|each)(?: of)?(?: (?:these|those|the|my))?(?: \w+)? (?:shows?|proves?|demonstrates?|reflects?|highlights?|have (?:prepared|taught|shown)|prepared)\b|\b(?:demonstrates?|showcases?|underscores?|is a testament to|speaks to) my\b/i;
const ABOUT_SCREENING = /\b(?:AI|automated)\b[^.]*\b(?:review|screen|summari[sz])\w*\b[^.]*\b(?:applica|candidat|letter)/i;

/**
 * Sentences that make a letter read as generated: a stock opening, a body
 * that starts mid-thought ("I also serve as…", usually left by a cut), a
 * sentence stacked with numbers, a self-grading line, or a reply to the
 * posting's AI-screening notice.
 */
export function letterStyleProblems(letter: string): LetterStyleProblem[] {
  const paragraphs = letter.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
    // The salutation and sign-off aren't prose.
    .filter((p) => !/^(?:dear|hi|hello|to whom)\b[^.!?]*,?$/i.test(p) && !/^(?:sincerely|best|regards|kind regards|thank you|thanks|respectfully)\b/i.test(p));
  const problems: LetterStyleProblem[] = [];
  let numbers = 0;
  paragraphs.forEach((paragraph, p) => {
    sentencesOf(paragraph).map((s) => s.trim()).filter(Boolean).forEach((sentence, i) => {
      const count = (sentence.match(NUMBER) ?? []).length;
      numbers += count;
      if (p === 0 && i === 0 && GENERIC_OPENING.test(sentence)) {
        problems.push({ sentence, problem: "a stock opening; start with who the candidate is and what draws them to this role" });
      } else if (p <= 1 && i === 0 && DANGLING.test(sentence)) {
        problems.push({ sentence, problem: "starts mid-thought (\"also\") with nothing before it" });
      } else if (count >= 3) {
        problems.push({ sentence, problem: "stacks several numbers like a résumé line; tell the story and keep the one number that matters" });
      } else if (GRADING.test(sentence)) {
        problems.push({ sentence, problem: "grades the candidate instead of saying something; cut it or replace it with a concrete detail" });
      } else if (ABOUT_SCREENING.test(sentence)) {
        problems.push({ sentence, problem: "responds to the posting's AI-screening notice, which isn't about the job" });
      }
    });
  });
  // The tells shared with answers (stated traits, repeated contrasts, award
  // name-drops, growth endings), for sentences not already flagged.
  for (const tell of writingTells(paragraphs.join("\n\n"), { maxNumbers: Number.POSITIVE_INFINITY })) {
    if (!problems.some((p) => p.sentence === tell.sentence)) problems.push(tell);
  }
  if (numbers > 6) {
    problems.push({ sentence: "", problem: `the letter has ${numbers} numbers; keep only the two or three that matter most and let the stories carry the rest` });
  }
  return problems;
}
