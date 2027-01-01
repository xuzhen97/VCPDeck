import { describe, expect, it } from "vitest";
import { matchCronExpression, minuteBucketKey } from "./cron-matcher.js";

describe("cron-matcher", () => {
	it("精确匹配 5 段 Cron 表达式", () => {
		const d = new Date(2027, 0, 1, 8, 30); // 2027-01-01 08:30 周五(5)
		expect(matchCronExpression("30 8 * * *", d)).toBe(true);
		expect(matchCronExpression("*/15 * * * 5", d)).toBe(true);
		expect(matchCronExpression("31 8 * * *", d)).toBe(false);
		expect(matchCronExpression("0 8 1 1 0", d)).toBe(false);
		expect(matchCronExpression("30 8 1 * 0", d)).toBe(true); // dom 命中
		expect(minuteBucketKey(d)).toBe("2027-01-01T08:30");
	});
});
