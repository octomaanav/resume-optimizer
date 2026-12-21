import { test, expect } from "@playwright/test";
import fs from "node:fs";
import vm from "node:vm";

/* Which stored answer a form field gets. Pure logic: no browser or app needed. */
type Field = { label: string; kind?: string };
const context = vm.createContext({});
vm.runInContext(fs.readFileSync("chrome-extension/sidebar/answer-match.js", "utf8"), context);
const resolve = vm.runInContext("TailrAnswers.resolve", context) as (field: Field, ctx: object) => string | null;

const profile = JSON.parse(fs.readFileSync("tests/fixtures/cs-candidate.json", "utf8"));
const demographics = { gender: "Male", race: "Asian", hispanic: "No", veteran: "I am not a protected veteran", disability: "No", pronouns: "" };
const saved = (question: string, templateAnswer: string, source = "") => ({ question, title: question.slice(0, 80), templateAnswer, source, updatedAt: 1 });
const ask = (label: string, docs: object[] = [], kind = "text") => resolve({ label, kind }, { profile, docs, demographics, site: "lever" });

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
  expect(ask("Why do you want to work here?", [saved("Why do you want to work here?", "Here", "ashby"), saved("Why do you want to work here?", "Lever", "lever")])).toBe("Lever");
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

test("self-identification comes only from the user's own settings", () => {
  expect(ask("Gender", [], "dropdown")).toBe("Male");
  expect(ask("Are you Hispanic/Latino?", [], "dropdown")).toBe("No");
  expect(ask("Sexual orientation", [], "dropdown")).toBeNull();
  expect(ask("Pronouns", [], "choice")).toBeNull(); // left blank in settings
  expect(ask("How would you describe your gender?", [], "text")).toBeNull();
  expect(ask("Do you need an accommodation for a disability?", [], "choice")).toBeNull();
  expect(resolve({ label: "Gender", kind: "dropdown" }, { profile, docs: [], demographics: {} })).toBeNull();
});
