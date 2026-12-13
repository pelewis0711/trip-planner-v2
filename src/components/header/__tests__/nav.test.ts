import { describe, expect, it } from "vitest";
import { MORE_NAV, PRIMARY_NAV, isActive, isMoreActive, userInitials } from "../nav";

describe("header nav", () => {
  it("keeps the routes unchanged", () => {
    expect(PRIMARY_NAV.map((n) => n.href)).toEqual(["/", "/catalog", "/calendar", "/itinerary", "/plans"]);
    expect(MORE_NAV.map((n) => n.href)).toEqual(["/friends", "/people"]);
  });

  it("marks only the matching item active", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/", "/catalog")).toBe(false);
    expect(isActive("/calendar", "/calendar")).toBe(true);
    expect(isActive("/plans", "/plans/compare")).toBe(true);
    expect(isActive("/people", "/peoplex")).toBe(false);
  });

  it("lights up More on Friends and Find people", () => {
    expect(isMoreActive("/friends")).toBe(true);
    expect(isMoreActive("/people")).toBe(true);
    expect(isMoreActive("/calendar")).toBe(false);
  });

  it("derives initials from a name, else the email", () => {
    expect(userInitials("Jane Doe", "x@y.edu")).toBe("JD");
    expect(userInitials(null, "jane.doe@example.edu")).toBe("JD");
    expect(userInitials(undefined, "pat4@example.edu")).toBe("P");
    expect(userInitials("", "")).toBe("?");
  });
});
