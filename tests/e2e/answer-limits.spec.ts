import { test, expect } from "@playwright/test";
import fs from "node:fs";
import vm from "node:vm";
import { fitAnswer } from "../../app/lib/ai-generate";

// Forms cap answers by characters or words. A draft over the cap must come
// back within it, and a limit must be read the way the form means it.

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const answer = "I built a scheduler so coordinators stop tracking sheets. It tracks 400 routes a week. " +
  "I learned to ship small and measure. That is the job I want next.";

test("an answer over a character limit drops whole sentences first", () => {
  const out = fitAnswer(answer, 92, 0);
  expect(out.length).toBeLessThanOrEqual(92);
  expect(out).toBe("I built a scheduler so coordinators stop tracking sheets. It tracks 400 routes a week.");
});

test("an answer over a word limit drops whole sentences first", () => {
  const out = fitAnswer(answer, 0, 20);
  expect(words(out)).toBeLessThanOrEqual(20);
  expect(out).toMatch(/\.$/);
});

test("one long sentence is cut at a whole word within either limit", () => {
  const long = "I rebuilt the ticketing workflow for a regional transit conference with React, a Postgres backend and printed passes, " +
    "which let staff clear the line in minutes instead of an hour and freed them for operations";
  const byWords = fitAnswer(long, 0, 12);
  expect(words(byWords)).toBe(12);
  expect(long.startsWith(byWords)).toBe(true);
  const byChars = fitAnswer(long, 60, 0);
  expect(byChars.length).toBeLessThanOrEqual(60);
  expect(long.startsWith(byChars)).toBe(true);
  expect(long[byChars.length]).toMatch(/[\s,]/); // ends on a word boundary
});

test("an answer within the limit is returned unchanged", () => {
  expect(fitAnswer(answer, 1000, 200)).toBe(answer);
  expect(fitAnswer(answer, 0, 0)).toBe(answer);
});

// getFieldLimit lives in content.js, which runs on job pages; load just that function.
const source = fs.readFileSync("chrome-extension/content.js", "utf8");
const fn = source.slice(source.indexOf("function getFieldLimit("), source.indexOf("/** Trim text to a hard char limit"));
const getFieldLimit = vm.runInNewContext(`(${fn})`) as (el: object, label: string) => { maxChars: number; maxWords: number };
const field = (maxlength?: number, nearby = "") => ({
  getAttribute: (name: string) => (name === "maxlength" && maxlength ? String(maxlength) : null),
  parentElement: { innerText: nearby, parentElement: null },
});

test("limits are read from maxlength, a counter, or the question, taking the tightest", () => {
  expect(getFieldLimit(field(500), "Why us?")).toEqual({ maxChars: 500, maxWords: 0 });
  expect(getFieldLimit(field(1000, "0 / 300 characters"), "Why us?")).toEqual({ maxChars: 300, maxWords: 0 });
  expect(getFieldLimit(field(), "Why us? (max 250 characters)")).toEqual({ maxChars: 250, maxWords: 0 });
  expect(getFieldLimit(field(), "Describe a project in 150 words or fewer")).toEqual({ maxChars: 0, maxWords: 150 });
  expect(getFieldLimit(field(), "No more than 200 words")).toEqual({ maxChars: 0, maxWords: 200 });
  expect(getFieldLimit(field(), "Tell us about yourself (150-300 words)")).toEqual({ maxChars: 0, maxWords: 300 });
});

test("a minimum length is not mistaken for a maximum", () => {
  for (const label of ["Minimum 100 words", "Please write at least 150 words", "No fewer than 50 words"]) {
    expect(getFieldLimit(field(), label).maxWords, label).toBe(0);
  }
});
