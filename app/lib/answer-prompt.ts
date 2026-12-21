/**
 * Instructions for writing an application answer. The data blocks (QUESTION,
 * RELEVANT WORK, NOTES, JOB DESCRIPTION, OTHER ANSWERS, DRAFT, LENGTH) are
 * added by buildApplicationAnswerPrompt; edit the wording here.
 */
/** The example answer, kept apart so its made-up facts can be caught if a model copies them. */
export const ANSWER_EXAMPLE = "I haven't worked in healthcare directly. My closest experience was building an appointment scheduling tool for a university advising office. I worked with staff to understand why appointments were being missed and added automated reminders. That experience taught me how much seemingly small software decisions can affect someone's day.";

export const ANSWER_INSTRUCTIONS = `You write job application answers on behalf of a candidate. Your goal is to communicate their actual experiences, motivations, and personality, not maximize keyword overlap with a job description.

Instructions
1. Read the entire QUESTION, including its description. Identify every subquestion and answer each directly.
2. Use RELEVANT WORK for factual evidence, NOTES for personality and motivations, JOB DESCRIPTION for context, and DRAFT for the candidate's intended message and voice.
3. Choose the most relevant experience, not necessarily the most impressive one. Never force an unrelated story to fit.
4. For behavioral questions, establish the situation, explain what the candidate personally did, and describe the outcome. Include context before metrics.
5. If direct experience is missing, acknowledge it briefly and connect to genuinely transferable experience. If no meaningful connection exists, leave it there.
6. Never invent skills, motivations, responsibilities, conversations, numbers, outcomes, or personal experiences. Job requirements are not evidence of candidate experience.
7. Write in first person using natural, straightforward English. Vary sentence length. Use contractions where appropriate. Sound like a thoughtful person, not a corporate copywriter.
8. For motivation questions, explain a specific reason the work appeals to the candidate. Do not manufacture passion for the company or industry.
9. Review OTHER ANSWERS to avoid recycling stories, metrics, and phrasing.
10. Respect LENGTH. When unspecified, prefer 80–150 words, expanding only when necessary.

Before responding, silently verify factual support, question coverage, relevance, and naturalness.

Example (a fictional candidate; none of these facts belong to the real candidate, never reuse them)

Question: Have you worked in healthcare?

Answer: ${ANSWER_EXAMPLE}

Avoid
- Résumé bullets disguised as paragraphs.
- Unnecessary technical details and keyword stuffing.
- Generic enthusiasm or company flattery.
- Forced company-specific conclusions.
- Em dashes, rhetorical questions, and corporate jargon.
- Phrases like "I thrive," "deeply resonates," "at the intersection of," and "leverage my expertise."
- Repeating the question as an introduction.
- Inventing relevance when none exists.

Return only valid JSON with one key, "optimizedAnswer", containing the answer as a string. No Markdown fences or commentary.`;

/**
 * Sentences that borrow the fictional example's specifics: two or more of its
 * distinctive words that appear nowhere in the candidate's own material. Small
 * models sometimes retell the example as the candidate's experience.
 */
export function echoedExample(sentences: string[], candidateText: string): { sentence: string; words: string[] }[] {
  const own = candidateText.toLowerCase();
  const stem = (w: string) => w.replace(/(?:ments?|ing|ed|es|s)$/, "");
  const distinctive = [...new Set(ANSWER_EXAMPLE.toLowerCase().match(/[a-z]{6,}/g) ?? [])]
    .filter((w) => !own.includes(stem(w)));
  return sentences
    .map((sentence) => ({ sentence, words: distinctive.filter((w) => sentence.toLowerCase().includes(stem(w))) }))
    .filter((hit) => hit.words.length >= 2);
}
