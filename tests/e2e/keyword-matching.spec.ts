import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { extractJdKeywordsDeterministic as extract, matchJdKeywords } from "../../app/lib/jd-keyword-extract";
import { relevantJdText } from "../../app/lib/jd-sections";

const jd = (requirements: string) => `Requirements\n${requirements}\n${"We work closely together on shared goals every week. ".repeat(3)}`;
const profile = (skills: string[], bullets: string[] = []) => ({
  skills,
  experience: [{ id: "e", company: "", title: "", location: "", start: "", end: "", type: "", bullets }],
});

test.describe("JD keywords", () => {
  test("everyday words are not read as technologies", () => {
    const words = extract(jd(
      "Go above and beyond with the rest of the team. 5 or less years. Express ideas clearly. Own go-to-market. " +
      "Work with R&D. Iterate in spring, react quickly and excel in ambiguity. Contact Robert R. Smith. Grade C or better.",
    ));
    for (const label of ["Go", "REST APIs", "Less", "LESS", "Express", "R", "Spring", "React", "Excel", "C"]) {
      expect(words).not.toContain(label);
    }
  });

  test("real mentions are found with their proper casing", () => {
    const words = extract(jd(
      "Go, R, C/C++ and Swift. iOS apps, dbt models, LLMs, K8s, Node JS, REST, CI / CD, Git, Express, a PhD, Excel.",
    ));
    for (const label of ["Go", "R", "C", "C++", "Swift", "iOS", "dbt", "LLMs", "Kubernetes", "Node.js", "REST APIs", "CI/CD", "Git", "Express", "PhD", "Excel"]) {
      expect(words, label).toContain(label);
    }
  });

  test("one skill counts once, however it is spelled", () => {
    const words = extract(jd("React, React.js, ReactJS. Postgres or PostgreSQL. Kubernetes (K8s). Full stack / full-stack."));
    expect(words.slice().sort()).toEqual(["Full-stack", "Kubernetes", "PostgreSQL", "React"]);
  });

  test("a word inside a longer term is not a second keyword", () => {
    const words = extract(jd("SQL Server, React Native, Spring Boot and GitHub Actions."));
    expect(words).toEqual(expect.arrayContaining(["SQL Server", "React Native", "Spring Boot", "GitHub Actions"]));
    for (const label of ["SQL", "React", "Spring", "GitHub"]) expect(words).not.toContain(label);
  });

  test("product names in links are ignored", () => {
    expect(extract(jd("Apply at https://jobs.example.com/python/docker or jobs@redis.io."))).toEqual([]);
  });

  test("typographic apostrophes still mark requirement sections", () => {
    const text = `About Acme\nWe build Solidity smart contracts for wallets.\nWhat you’ll do\nBuild services in Python and Kafka. ${"Work with partner teams. ".repeat(6)}\nBenefits\nStipend for Docker conferences.`;
    expect(extract(text).sort()).toEqual(["Apache Kafka", "Python"]);
  });

  test("a requirement line is not mistaken for a boilerplate heading", () => {
    const text = `Requirements\nAbout 5 years of Python\nBenefits administration experience with Salesforce\n${"Work with partner teams. ".repeat(6)}`;
    expect(extract(text)).toEqual(expect.arrayContaining(["Python", "Salesforce"]));
  });

  test("boilerplate is dropped even when no requirement heading is recognised", () => {
    expect(relevantJdText("Build Python tools\nBenefits\nDocker stipend")).not.toContain("Docker");
  });
});

test.describe("profile matching", () => {
  test("spelling variants match in both directions", () => {
    const result = matchJdKeywords(
      jd("Kubernetes, PostgreSQL, Node.js, Golang, REST APIs, microservices, Amazon Web Services."),
      profile(["k8s", "postgres", "NodeJS", "go", "AWS"], ["Built a **RESTful** API as a microservice"]),
    );
    expect(result.missing).toEqual([]);
    expect(result.score).toBe(100);
  });

  test("a similar name is not a match", () => {
    const result = matchJdKeywords(jd("Java, Go and C++."), profile(["JavaScript", "Django", "C#"], ["Go to market for the rest of EMEA"]));
    expect(result.matched).toEqual([]);
    expect(result.score).toBe(0);
  });

  test("a phrase cannot match across two separate skills", () => {
    const result = matchJdKeywords(jd("Machine learning."), profile(["Machine", "Learning"]));
    expect(result.matched).toEqual([]);
  });

  test("skills, project tech, summary and education all count", () => {
    const result = matchJdKeywords(jd("Rust, Figma, Tableau, Statistics."), {
      skills: ["Rust / Tokio"],
      summary: "Figma prototypes",
      projects: [{ id: "p", role: "", name: "", link: "", location: "", start: "", end: "", tech: ["Tableau"], bullets: [] }],
      education: [{ id: "s", school: "", degree: "BS Statistics", location: "", start: "", end: "", details: [] }],
    });
    expect(result.missing).toEqual([]);
  });

  test("no description means no score rather than zero", () => {
    expect(matchJdKeywords("", null).score).toBeNull();
  });
});

test("the extension ships the current matcher", () => {
  execFileSync(process.execPath, ["scripts/build-extension.mjs", "--check"]);
});
