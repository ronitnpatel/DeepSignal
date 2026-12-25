import { expect, it } from "vitest";
import { formatEasternTime } from "./display-time";

it("uses Eastern Standard Time and the correct calendar day", () => {
  expect(formatEasternTime("2026-12-22T00:15:00Z")).toBe("Dec 21, 2026, 7:15:00 PM EST");
});
it("uses Eastern Daylight Time in summer", () => {
  expect(formatEasternTime("2026-07-21T20:15:00Z")).toBe("Jul 21, 2026, 4:15:00 PM EDT");
});
it("handles unavailable timestamps", () => {
  expect(formatEasternTime("unknown")).toBe("Time unavailable");
});