import { generateOpenAiCompatibleJson } from "./openai-compatible";

/** Groq's OpenAI-compatible JSON chat API. Keys stay on the server. */
export function generateGroqJson(req: Request, prompt: string): Promise<Response | string> {
  return generateOpenAiCompatibleJson(req, "groq", prompt);
}
