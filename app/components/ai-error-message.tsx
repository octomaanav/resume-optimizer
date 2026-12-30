import Link from "next/link";

const SETTINGS_PHRASE = "Settings → AI provider";

/** An AI error, with "Settings → AI provider" (the missing-key message) as a link there. */
export function AiErrorMessage({ message }: { message: string }) {
  const at = message.indexOf(SETTINGS_PHRASE);
  if (at < 0) return <>{message}</>;
  return (
    <>
      {message.slice(0, at)}
      <Link href="/settings" className="font-medium underline underline-offset-2">{SETTINGS_PHRASE}</Link>
      {message.slice(at + SETTINGS_PHRASE.length)}
    </>
  );
}
