import { test, expect } from "@playwright/test";
import fs from "node:fs";
import vm from "node:vm";

/* Which stored answer a form field gets. Pure logic: no browser or app needed. */
type Field = { label: string; kind?: string };
const context = vm.createContext({ URL }); // the browser provides URL
vm.runInContext(fs.readFileSync("chrome-extension/sidebar/answer-match.js", "utf8"), context);
const resolve = vm.runInContext("TailrAnswers.resolve", context) as (field: Field, ctx: object) => string | null;

const profile = JSON.parse(fs.readFileSync("tests/fixtures/cs-candidate.json", "utf8"));
const saved = (question: string, templateAnswer: string, source = "") => ({ question, title: question.slice(0, 80), templateAnswer, source, updatedAt: 1 });
const ask = (label: string, docs: object[] = [], kind = "text") => resolve({ label, kind }, { profile, docs, site: "lever" });

test("profile facts fill only fields that ask for them", () => {
  const [first, last] = profile.name.split(" ");
  expect(ask("First name *")).toBe(first);
  expect(ask("Surname")).toBe(last);
  expect(ask("Preferred Name (if applicable)")).toBe(first);
  expect(ask("Preferred Name | What would you like us to call you?")).toBe(first);
  expect(ask("Confirm your email")).toBe(profile.email);
  expect(ask("Phone Number")).toBe(profile.phone);
  expect(ask("Where are you currently located?")).toBe(profile.location);
  expect(ask("City")).toBe("Boston");
  for (const label of [
    "Name Pronunciation | How do you pronounce your name?", "Emergency contact name", "Reference email", "Middle name",
    "Phone country code", "Who referred you? (full name)", "Would you like to receive email updates?", "Do you have a bachelor's degree?",
    "Are you comfortable working at our NYC location?", "Describe a school project you are proud of", "Where do you plan on working from?",
  ]) expect(ask(label), label).toBeNull();
});

test("questions with nothing stored are left alone", () => {
  const docs = [saved("How did you hear about us?", "Other"), saved("Gender", "Male")];
  expect(ask("(Optional) If you selected other or would like to share more about how you heard about us, please do so here.", docs)).toBeNull();
  expect(ask("If you answered yes, please explain your visa sponsorship needs", [saved("Will you require visa sponsorship?", "No")])).toBeNull();
  expect(ask("If you selected other, describe your gender", docs)).toBeNull();
  expect(ask("Why do you want to work here?")).toBeNull();
});

test("a saved answer follows its question across wordings and boards", () => {
  expect(ask("Will you now or in the future require Acme to sponsor an immigration case?", [saved("Do you need visa sponsorship?", "No")])).toBe("No");
  expect(ask("Please tell us how you heard about this opportunity.", [saved("How did you hear about this job?", "LinkedIn")])).toBe("LinkedIn");
  expect(ask("What is your notice period?", [saved("What is your notice period?", "Two weeks", "greenhouse")])).toBe("Two weeks");
  expect(ask("What is your notice period?", [saved("What is your notice period?", "Ashby", "ashby"), saved("What is your notice period?", "Lever", "lever")])).toBe("Lever");
});

test("a similar question is not the same question", () => {
  const cases: [string, string][] = [
    ["Are you authorized to work in the United States?", "Are you authorized to work in the country where the job is located?"],
    ["Are you authorized to work?", "Are you authorized to work in Canada?"],
    ["Are you authorized to work in the United States?", "Will you require sponsorship to work in the United States?"],
    ["Do you require sponsorship?", "Can you work without sponsorship?"],
    ["How many years of professional experience do you have with Python?", "How many years of professional experience do you have with Java?"],
    ["Do you have a minimum of 5 years of experience building software?", "Do you have a minimum of 7 years of experience building software?"],
    ["Why do you want to work at Ramp?", "Why do you want to work at Palantir?"],
    ["Why do you want to work here?", "Where do you want to work?"],
    ["Have you previously worked for Acme?", "Have you previously worked for Deloitte?"],
  ];
  for (const [question, asked] of cases) expect(ask(asked, [saved(question, "Stored")]), asked).toBeNull();
});

test("self-identification uses saved answers to the same kind of question, never a loose match", () => {
  const docs = [
    saved("Gender", "Male"), saved("Please identify your race", "Asian"), saved("Are you Hispanic/Latinx?", "No"),
    saved("Veteran Status", "I am not a protected veteran"), saved("Disability Status", "No, I do not have a disability"),
    saved("Are you a person of transgender experience?", "No"),
  ];
  // Other wordings of a saved question.
  expect(ask("What is your gender identity?", docs, "dropdown")).toBe("Male");
  expect(ask("Which ethnicity(ies) do you identify with? Please select all that apply.", docs, "checkbox")).toBe("Asian");
  expect(ask("Are you Hispanic or Latino?", docs, "choice")).toBe("No");
  expect(ask("US candidates only: Are you a veteran/have you served in the military?", docs, "choice")).toBe("I am not a protected veteran");
  expect(ask("Do you live with a disability (as outlined by the ADA)?", docs, "choice")).toBe("No, I do not have a disability");
  // Never across kinds, and never by loose wording.
  expect(ask("Pronouns", docs, "choice")).toBeNull();
  expect(ask("Sexual orientation", docs, "dropdown")).toBeNull();
  expect(ask("Do you identify as transgender?", docs, "choice")).toBeNull(); // saved, but in other words
  expect(ask("Are you a person of transgender experience?", docs, "choice")).toBe("No"); // the same words
  expect(ask("How would you describe your gender?", docs, "text")).toBeNull(); // free text
  expect(ask("Do you need an accommodation for a disability?", docs, "choice")).toBeNull();
  expect(ask("Gender", [], "dropdown")).toBeNull();
  // The closest saved wording wins.
  const two = [saved("Race", "Asian (Not Hispanic or Latino)"), saved("Please select up to 2 ethnicities that you most closely identify with.", "South Asian")];
  expect(ask("Please select up to 2 ethnicities you identify with", two, "checkbox")).toBe("South Asian");
});

test("a 'why this company' answer written for one company is not reused for another", () => {
  const why = saved("Why do you want to work here?", "Ramp's focus on finance automation matches the expense tooling I built.");
  const on = (url: string, title: string) => (label: string, docs: object[]) =>
    resolve({ label, kind: "text" }, { profile, docs, site: "greenhouse", url, title });
  const ramp = on("https://jobs.ashbyhq.com/ramp/123/application", "Software Engineer @ Ramp");
  const plaid = on("https://job-boards.greenhouse.io/plaid/jobs/456", "Job Application for Software Engineer at Plaid");
  const unknown = on("https://careers.example.com/apply/789", "Apply now");

  // Same question, the company it was written for: reused.
  expect(ramp("Why do you want to work here?", [why])).toBe(why.templateAnswer);
  // Another company, or a page whose company can't be told: skipped.
  expect(plaid("Why do you want to work here?", [why])).toBeNull();
  expect(unknown("Why do you want to work here?", [why])).toBeNull();
  // A saved question naming the company doesn't carry to a generic one elsewhere.
  expect(plaid("Why do you want to work here?", [saved("Why do you want to work at Ramp?", "Finance automation.")])).toBeNull();
  // Other wordings of the same question are treated the same way.
  expect(plaid("Why Plaid?", [why])).toBeNull();
  for (const label of ["What excites you about joining us?", "Why are you interested in this role?"]) {
    expect(plaid(label, [saved(label, "Ramp's focus on finance automation.")]), label).toBeNull();
  }
  expect(plaid("Why Plaid?", [saved("Why Plaid?", "Plaid's APIs are what I build on.")])).toBe("Plaid's APIs are what I build on.");
  // A company name counts only as whole words: "ramped up" does not name Ramp.
  const rampUp = saved("Why do you want to work here?", "I ramped up quickly on payments infrastructure.");
  const ramp2 = on("https://jobs.ashbyhq.com/ramp/9", "Ramp");
  expect(ramp2("Why do you want to work here?", [rampUp])).toBeNull();
  expect(on("https://job-boards.greenhouse.io/acme-labs/jobs/1", "")("Why do you want to work here?",
    [saved("Why do you want to work here?", "Acme Labs builds the tools I use.")])).toBe("Acme Labs builds the tools I use.");
  // Questions about the candidate, not the company, are unaffected.
  const leave = saved("Why are you leaving your current job?", "I'm finishing my degree.");
  expect(plaid("Why are you leaving your current job?", [leave])).toBe(leave.templateAnswer);
});

test("the hiring company comes from the board's URL or the page title, never the role", () => {
  const names = vm.runInContext("TailrAnswers.hiringCompanies", context) as (p: object) => string[];
  expect(names({ url: "https://jobs.lever.co/wonderschool/abc", title: "Wonderschool - Software Engineer" })).toEqual(["wonderschool"]);
  expect(names({ url: "https://nvidia.wd5.myworkdayjobs.com/en-US/careers/job/1" })).toEqual(["nvidia"]);
  expect(names({ url: "https://boards.greenhouse.io/embed/job_app?for=figma&token=1" })).toEqual(["figma"]);
  expect(names({ url: "https://example.com/jobs/1", title: "Software Engineer - Remote | Careers" })).toEqual([]);
});
