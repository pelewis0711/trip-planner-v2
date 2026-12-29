import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

it("chat offers no way to send a trip, and still shows the ones already sent", () => {
  const page = read("src/app/messages/[id]/page.tsx");
  expect(page).not.toMatch(/trip_card|label:'Trip'|share_token/);
  expect(read("src/components/social/MessageBubble.tsx")).toContain("m.kind==='trip_card'");
});
