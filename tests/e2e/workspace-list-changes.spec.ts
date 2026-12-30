import { test, expect } from "@playwright/test";
import { applyListChanges, asListChanges } from "../../app/lib/database/workspace-row";
import { defaultWorkspacePayload, webUrl, type ApplicationDoc } from "../../app/lib/document-schemas";

const app = (id: string, company = id): ApplicationDoc =>
  ({ id, company, role: "", status: "saved", events: [], createdAt: 1, updatedAt: 1 }) as unknown as ApplicationDoc;

test("a save from an older tab keeps items another tab added meanwhile", () => {
  const baseline = { ...defaultWorkspacePayload(), applications: [app("a"), app("b")] };
  // This tab edits "a" and deletes "b"; meanwhile the extension added "c" on the server.
  const patch = asListChanges({ applications: [app("a", "Acme")] }, baseline);
  expect(patch.applications).toBeUndefined();
  expect(patch.changes?.applications?.upsert.map((x) => x.id)).toEqual(["a"]);
  expect(patch.changes?.applications?.remove).toEqual(["b"]);

  const server = [app("c"), app("a"), app("b")];
  const next = applyListChanges(server, patch.changes!.applications as never);
  expect(next.map((x) => [x.id, x.company])).toEqual([["c", "c"], ["a", "Acme"]]);
});

test("new items land where the client put them; untouched items aren't sent", () => {
  const baseline = { ...defaultWorkspacePayload(), applications: [app("a"), app("b")] };
  const patch = asListChanges({ applications: [app("new"), app("a"), app("b")] }, baseline);
  expect(patch.changes?.applications?.upsert.map((x) => x.id)).toEqual(["new"]);
  const next = applyListChanges([app("a"), app("b")], patch.changes!.applications as never);
  expect(next.map((x) => x.id)).toEqual(["new", "a", "b"]);
});

test("job links must be web addresses", () => {
  expect(webUrl("boards.greenhouse.io/acme/jobs/1")).toBe("https://boards.greenhouse.io/acme/jobs/1");
  expect(webUrl("javascript:alert(1)")).toBeNull();
  expect(webUrl("not a url")).toBeNull();
  expect(webUrl("")).toBeNull();
});
