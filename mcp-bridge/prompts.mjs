/**
 * Shared MCP prompts for both the local bridge (mcp-bridge/tailr-mcp.mjs)
 * and the remote server (app/api/mcp/route.ts).
 */

export const APPLY_PROMPT_META = {
  name: "apply",
  title: "Apply to jobs with Tailr",
  description: "Find matching jobs and prepare filled, tailored applications in Chrome (default 5 jobs).",
  arguments: [
    { name: "query", description: "Role, keywords, location, or company boards (e.g. 'backend engineer in NYC' or 'stripe, datadog')", required: false },
    { name: "count", description: "How many jobs to prepare (1–10, default 5)", required: false },
  ],
};

export function buildApplyPromptResult(args = {}, { hasBrowserTools = true } = {}) {
  const query = String(args?.query || "").trim();
  const parsedCount = Number.parseInt(String(args?.count || "5"), 10);
  const count = Number.isFinite(parsedCount) && parsedCount >= 1 && parsedCount <= 10 ? parsedCount : 5;

  const lines = [
    `Prepare ${count} high-fit job application${count === 1 ? "" : "s"} for the user${query ? ` matching: ${query}` : ""}.`,
    "",
    "Follow this fast, grounded workflow:",
    "1. Call get_profile (and list_applications if available) first so you know the user's real background and skip any job already applied to.",
    `2. Find ${count} matching openings using find_jobs (Greenhouse, Lever, or Ashby boards from the request, their saved boards, or your web search for companies' Greenhouse/Lever/Ashby boards). Pick the ${count} highest-fit roles not already applied to.`,
    hasBrowserTools
      ? "3. Call prepare_applications({ urls, jobDetails }) ONCE with all selected URLs, passing each job's description, title, and company in jobDetails. This opens all tabs in parallel, clicks Apply where needed, autofills stored answers and profile history, tailors every résumé in parallel, builds the PDFs, and attaches each PDF."
      : "3. Since this remote connection has no browser tools, call tailor_resume + build_resume_pdf for each selected job (and write_cover_letter if helpful) and give the user the direct apply links and PDFs. (For autonomous tab opening and autofill, tell the user to install the local Tailr Chrome bridge.)",
    hasBrowserTools
      ? "4. For any application that returns openQuestions, generate grounded answers in parallel using answer_question (or get_writing_context + check_answer) and call fill_fields on its tabId. Never invent experience, tools, or metrics; leave a field blank if unsupported."
      : "4. Answer any screening questions only from facts in get_profile / get_notes.",
    hasBrowserTools
      ? `5. Stop before submitting unless the user explicitly asked to submit AND enabled submitting in Tailr Settings. Present a clear summary table of all ${count} prepared Chrome tabs (company, role, fields filled, résumé attached, and any open questions left for review).`
      : "5. Present a clear summary of the tailored materials and direct links.",
  ];

  return {
    description: APPLY_PROMPT_META.description,
    messages: [
      {
        role: "user",
        content: { type: "text", text: lines.join("\n") },
      },
    ],
  };
}
