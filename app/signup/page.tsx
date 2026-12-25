import { connection } from "next/server";
import { Suspense } from "react";

import { AuthForm } from "../components/auth-form";

export default async function SignupPage() {
  // Read the OAuth keys per request: a page prerendered during `docker build`
  // would freeze whatever env the build had (none on Render).
  await connection();
  const oauth = {
    google: Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET),
    github: Boolean(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET),
  };

  return (
    <Suspense fallback={null}>
      <AuthForm mode="signup" oauth={oauth} />
    </Suspense>
  );
}
