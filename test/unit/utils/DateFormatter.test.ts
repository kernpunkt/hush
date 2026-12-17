import { describe, it, expect } from 'vitest'
import DateFormatter from "../../../src/utils/DateFormatter";

describe("DateFormatter.formatDate", () => {
    it("prints the hour on the 24-hour clock and the minutes", () => {
        expect(DateFormatter.formatDate(new Date(2026, 11, 2, 15, 40, 12))).toBe("2026-12-02 15:40:12");
    });

    it("prints a date string in local time, with leading zeros", () => {
        expect(DateFormatter.formatDate("2026-12-02T09:05:07")).toBe("2026-12-02 09:05:07");
    });
});
