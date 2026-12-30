/**
 * Auth.js v5 — Google + GitHub OAuth and email/password credentials,
 * all backed by the local Postgres instance via Drizzle.
 *
 * Session strategy is JWT: the Credentials provider cannot use database
 * sessions in Auth.js v5. The Drizzle adapter still persists users and linked
 * OAuth accounts, so `session.user.id` is a real users.id in every case.
 */
import { compare } from "bcryptjs";
import { eq } from "drizzle-orm";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { z } from "zod";

import { db } from "@/app/lib/db";
import {
  accounts,
  sessions,
  users,
  verificationTokens,
} from "@/app/lib/db/schema";
import { LOGIN_IP_RATE_LIMIT, LOGIN_ACCOUNT_RATE_LIMIT, LOGIN_RATE_LIMIT } from "@/app/lib/constants";
import { clientIp, rateLimit } from "@/app/lib/rate-limit";

/** Too many attempts: the sign-in form says so instead of "wrong password". */
class TooManyAttempts extends CredentialsSignin {
  code = "rate_limited";
}

const CredentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

/** Providers are only offered when their env vars are actually configured. */
const oauthProviders = [
  ...(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
    ? [
        Google({
          clientId: process.env.AUTH_GOOGLE_ID,
          clientSecret: process.env.AUTH_GOOGLE_SECRET,
          allowDangerousEmailAccountLinking: true,
        }),
      ]
    : []),
  ...(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET
    ? [
        // No automatic linking by email: GitHub can report a primary address
        // its owner never verified, which would hand them someone else's account.
        GitHub({
          clientId: process.env.AUTH_GITHUB_ID,
          clientSecret: process.env.AUTH_GITHUB_SECRET,
        }),
      ]
    : []),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    ...oauthProviders,
    Credentials({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw, request) {
        const parsed = CredentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        const { email, password } = parsed.data;
        // Each attempt can cost a bcrypt compare; cap guesses per account and per address.
        const ip = clientIp(request);
        if (
          rateLimit(`login:${email.toLowerCase()}:${ip}`, LOGIN_RATE_LIMIT) ||
          rateLimit(`login-ip:${ip}`, LOGIN_IP_RATE_LIMIT) ||
          rateLimit(`login:${email.toLowerCase()}`, LOGIN_ACCOUNT_RATE_LIMIT)
        ) {
          throw new TooManyAttempts();
        }
        const row = await db.query.users.findFirst({
          where: eq(users.email, email.toLowerCase()),
        });

        // No row, or an OAuth-only account with no password set.
        if (!row?.passwordHash) return null;

        const valid = await compare(password, row.passwordHash);
        if (!valid) return null;

        return {
          id: row.id,
          email: row.email,
          name: row.name,
          image: row.image,
        };
      },
    }),
  ],
  callbacks: {
    signIn({ account, profile }) {
      // Google links to an existing account by email, so the address must be verified.
      if (account?.provider === "google") return profile?.email_verified === true;
      return true;
    },
    async jwt({ token, user, account }) {
      if (user?.id) {
        token.sub = user.id;
        if (account?.provider) token.provider = account.provider;
        return token;
      }
      // A password session lasts only while the account still has that
      // password. linkAccount() removes an unproven one when the real owner
      // signs in with Google, which must also end whoever set it's session.
      if (token.provider === "credentials" && token.sub) {
        const row = await db.query.users.findFirst({
          where: eq(users.id, token.sub),
          columns: { passwordHash: true },
        });
        if (!row?.passwordHash) return null;
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
  events: {
    /**
     * Sign-up never confirms the email address, so anyone could register a
     * password under someone else's address before they first use Google.
     * When a verified Google sign-in links to such an account, drop that
     * unproven password so whoever set it is locked out.
     */
    async linkAccount({ user, account }) {
      if (account.provider !== "google" || !user.id) return;
      const row = await db.query.users.findFirst({ where: eq(users.id, user.id) });
      if (!row || row.emailVerified) return;
      await db
        .update(users)
        .set({ emailVerified: new Date(), ...(row.passwordHash ? { passwordHash: null } : {}) })
        .where(eq(users.id, user.id));
    },
  },
});

/** Returns the signed-in user's id, or null. Use in route handlers. */
export async function currentUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}
