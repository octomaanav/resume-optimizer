import { test, expect } from "@playwright/test";
import { guardResumeBulletFacts } from "../../app/lib/resume-fact-guard";
import { ProfileSchema } from "../../app/lib/profile-model";

// A rewrite can keep every word and number from its entry and still say
// something the candidate never did: a metric moved onto another result,
// "contributed" turned into "led", a team size changed. These cases are the
// ones a word-overlap check misses, so each one is pinned here. Fictional data.
const profile = ProfileSchema.parse({
  experience: [
    { id: "orders", company: "Northwind", title: "Software Engineer", start: "Jun 2024", end: "Present", bullets: [
      "Increased checkout throughput by 40% by batching PostgreSQL writes",
      "Reduced p95 API latency from 900ms to 300ms with Redis caching",
      "Contributed to the payment service migration with a team of 3 engineers",
      "Led weekly code reviews for 2 interns",
    ] },
  ],
  projects: [
    { id: "share", name: "Snapshare", tech: ["TypeScript", "AWS", "Docker"], bullets: [
      "Cut storage costs 30% by deduplicating uploads with content hashes in S3",
      "Added presigned URLs so browsers upload straight to S3",
      "Packaged the API with Docker",
    ] },
  ],
});
const orders = profile.experience[0].bullets;
const share = profile.projects[0].bullets;

/** Rewrite one bullet of an entry, keep the rest, and return the check's verdict on it. */
function check(kind: "orders" | "share", index: number, rewrite: string, jd = "") {
  const source = kind === "orders" ? orders : share;
  const bullets = source.map((b, i) => (i === index ? rewrite : b));
  const exp: Record<string, string[]> = kind === "orders" ? { orders: bullets } : {};
  const proj: Record<string, string[]> = kind === "share" ? { share: bullets } : {};
  const warnings = guardResumeBulletFacts(profile, exp, proj, jd);
  const kept = (kind === "orders" ? exp.orders : proj.share)[index];
  return { reasons: warnings.map((w) => w.reason.split(";")[0]), kept };
}

test("honest rewrites of the same facts still pass", () => {
  for (const [kind, index, rewrite] of [
    ["orders", 0, "Batched PostgreSQL writes, increasing checkout throughput by 40%"],
    ["orders", 1, "Cut p95 API latency from 900ms to 300ms using Redis caching"],
    ["orders", 2, "Contributed to migrating the payment service alongside a team of 3 engineers"],
    ["share", 0, "Deduplicated S3 uploads with content hashes, cutting storage costs 30%"],
  ] as const) {
    expect(check(kind, index, rewrite), rewrite).toEqual({ reasons: [], kept: rewrite });
  }
});

test("a percentage can't move to a different result (throughput becomes latency)", () => {
  const r = check("orders", 0, "Cut checkout latency by 40% by batching PostgreSQL writes");
  expect(r.reasons).toHaveLength(1);
  expect(r.kept).toBe(orders[0]);
});

test("contributing can't become leading, even when the entry leads something else", () => {
  for (const rewrite of [
    "Led the payment service migration with a team of 3 engineers",
    "Owned the payment service migration with a team of 3 engineers",
  ]) {
    const r = check("orders", 2, rewrite);
    expect(r.reasons, rewrite).toHaveLength(1);
    expect(r.kept).toBe(orders[2]);
  }
});

test("a team size can't change, and a team can't become people the candidate managed", () => {
  for (const rewrite of [
    "Contributed to the payment service migration with a team of 5 engineers",
    "Managed 3 engineers through the payment service migration",
  ]) {
    const r = check("orders", 2, rewrite);
    expect(r.reasons, rewrite).toHaveLength(1);
    expect(r.kept).toBe(orders[2]);
  }
});

test("a result can't be credited to a different piece of work in the same project", () => {
  // The 30% came from deduplication, not from presigned URLs.
  const r = check("share", 1, "Added presigned URLs so browsers upload straight to S3, cutting storage costs 30%");
  expect(r.reasons).toHaveLength(1);
  expect(r.kept).toBe(share[1]);
});

test("a tool the job wants but the entry never used is not added", () => {
  const jd = "Platform Engineer\nRequirements\n- Docker and Kubernetes\n- AWS";
  const r = check("share", 2, "Packaged and deployed the API with Docker and Kubernetes", jd);
  expect(r.reasons).toEqual(["Technology or skill not supported by this profile entry"]);
  expect(r.kept).toBe(share[2]);
});
