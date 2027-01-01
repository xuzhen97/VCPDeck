/**
 * 轻量 5 段标准 Cron 表达式匹配器（分 时 日 月 周，ADR-0089）。
 *
 * 零第三方依赖；按当前分钟粒度精确匹配，供 BuiltinAgentSchedulerService 使用。
 */

function matchCronField(
	expr: string,
	value: number,
	min: number,
	max: number,
	allowSevenAsZero = false,
): boolean {
	const segments = expr.split(",");
	for (const seg of segments) {
		const [base, stepStr] = seg.split("/");
		const step = stepStr !== undefined ? Number(stepStr) : 1;
		if (!Number.isInteger(step) || step < 1) continue;

		let start = min;
		let end = max;
		if (base && base !== "*") {
			if (base.includes("-")) {
				const [a, b] = base.split("-");
				start = Number(a);
				end = Number(b);
			} else {
				const exact = Number(base);
				start = exact;
				end = exact;
			}
		}

		for (let candidate = start; candidate <= end; candidate += step) {
			const normalized = allowSevenAsZero && candidate === 7 ? 0 : candidate;
			if (normalized === value) return true;
		}
	}
	return false;
}

/** 判断指定时间点（默认当前分钟）是否命中 5 段 Cron 表达式。 */
export function matchCronExpression(cronExpr: string, date: Date): boolean {
	const parts = cronExpr.trim().replace(/\s+/g, " ").split(" ");
	if (parts.length !== 5) return false;
	const [minExpr, hourExpr, domExpr, monthExpr, dowExpr] = parts as [
		string,
		string,
		string,
		string,
		string,
	];

	const minute = date.getMinutes();
	const hour = date.getHours();
	const dom = date.getDate();
	const month = date.getMonth() + 1;
	const dow = date.getDay(); // 0=周日 .. 6=周六

	if (!matchCronField(minExpr, minute, 0, 59)) return false;
	if (!matchCronField(hourExpr, hour, 0, 23)) return false;
	if (!matchCronField(monthExpr, month, 1, 12)) return false;

	const domWild = domExpr === "*";
	const dowWild = dowExpr === "*";
	const domMatched = matchCronField(domExpr, dom, 1, 31);
	const dowMatched = matchCronField(dowExpr, dow, 0, 7, true);

	// 标准 POSIX cron 语义：日与周均非 * 时满足其一即命中；否则取交集
	if (!domWild && !dowWild) {
		return domMatched || dowMatched;
	}
	return domMatched && dowMatched;
}

/** 返回截断到分钟级的 key（YYYY-MM-DDTHH:MM），防止同一分钟内重复触发。 */
export function minuteBucketKey(date: Date): string {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
		date.getDate(),
	).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(
		date.getMinutes(),
	).padStart(2, "0")}`;
}
