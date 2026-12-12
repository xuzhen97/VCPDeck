import type {
	DomainEventInfo,
	EventCondition,
	EventConditionOperators,
} from "@vcpdeck/shared";

/**
 * 业务区匹配：订阅为 "*" 匹配全业务区，否则严格相等。
 */
export function matchDomain(subDomain: string, eventDomain: string): boolean {
	return subDomain === "*" || subDomain === eventDomain;
}

/**
 * 分层主题通配符匹配（点分命名）：
 * - `*`  匹配单个段（不含 `.`）
 * - `**` 匹配零个或多个段
 * - 单独 `"*"` 兼容全主题通配
 */
export function matchTopicPattern(pattern: string, topic: string): boolean {
	if (pattern === "*" || pattern === "**") return true;
	if (!pattern.includes("*")) return pattern === topic;

	const patSegs = pattern.split(".");
	const topicSegs = topic.split(".");

	const dp = (pi: number, ti: number): boolean => {
		while (pi < patSegs.length && ti < topicSegs.length) {
			const p = patSegs[pi];
			if (p === "**") {
				// ** 匹配 0..剩余全部段
				for (let skip = ti; skip <= topicSegs.length; skip += 1) {
					if (dp(pi + 1, skip)) return true;
				}
				return false;
			}
			if (!matchSegment(p, topicSegs[ti])) return false;
			pi += 1;
			ti += 1;
		}
		while (pi < patSegs.length && patSegs[pi] === "**") {
			pi += 1;
		}
		return pi === patSegs.length && ti === topicSegs.length;
	};

	return dp(0, 0);
}

function matchSegment(patternSeg: string, topicSeg: string): boolean {
	if (patternSeg === "*") return true;
	if (!patternSeg.includes("*")) return patternSeg === topicSeg;
	const escaped = patternSeg
		.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
		.replace(/\*/g, "[^.]*");
	return new RegExp(`^${escaped}$`).test(topicSeg);
}

export function matchAnyTopic(patterns: string[], topic: string): boolean {
	for (const pattern of patterns) {
		if (matchTopicPattern(pattern, topic)) return true;
	}
	return false;
}

/**
 * 按路径提取事件字段：支持顶层属性（domain/type/source/severity/subject/hopCount）
 * 以及 `payload.a.b` 嵌套路径。
 */
export function resolveEventField(
	event: Pick<
		DomainEventInfo,
		"domain" | "type" | "source" | "severity" | "subject" | "hopCount" | "payload"
	>,
	path: string,
): unknown {
	if (path === "domain") return event.domain;
	if (path === "type") return event.type;
	if (path === "source") return event.source;
	if (path === "severity") return event.severity;
	if (path === "subject") return event.subject;
	if (path === "hopCount") return event.hopCount;
	if (path === "payload") return event.payload;

	if (!path.startsWith("payload.")) return undefined;
	const parts = path.slice("payload.".length).split(".");
	let cur: unknown = event.payload;
	for (const part of parts) {
		if (cur === null || cur === undefined || typeof cur !== "object") {
			return undefined;
		}
		cur = (cur as Record<string, unknown>)[part];
	}
	return cur;
}

function isOperatorObject(value: unknown): value is EventConditionOperators {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const keys = Object.keys(value as Record<string, unknown>);
	if (keys.length === 0) return false;
	const ops = new Set([
		"eq",
		"ne",
		"gt",
		"gte",
		"lt",
		"lte",
		"in",
		"inIgnoreCase",
		"contains",
		"exists",
	]);
	return keys.every((k) => ops.has(k));
}

/**
 * JSON 条件表达式求值：所有键之间为逻辑 AND。
 */
export function matchCondition(
	condition: EventCondition,
	event: Pick<
		DomainEventInfo,
		"domain" | "type" | "source" | "severity" | "subject" | "hopCount" | "payload"
	>,
): boolean {
	const entries = Object.entries(condition);
	if (entries.length === 0) return true;

	for (const [path, expected] of entries) {
		const actual = resolveEventField(event, path);
		if (Array.isArray(expected)) {
			if (!expected.includes(actual)) return false;
			continue;
		}
		if (isOperatorObject(expected)) {
			if (expected.exists !== undefined) {
				const exists = actual !== undefined && actual !== null;
				if (exists !== expected.exists) return false;
			}
			if (expected.eq !== undefined && actual !== expected.eq) return false;
			if (expected.ne !== undefined && actual === expected.ne) return false;
			if (expected.gt !== undefined) {
				if (typeof actual !== "number" || !(actual > expected.gt)) return false;
			}
			if (expected.gte !== undefined) {
				if (typeof actual !== "number" || !(actual >= expected.gte))
					return false;
			}
			if (expected.lt !== undefined) {
				if (typeof actual !== "number" || !(actual < expected.lt)) return false;
			}
			if (expected.lte !== undefined) {
				if (typeof actual !== "number" || !(actual <= expected.lte))
					return false;
			}
			if (expected.in !== undefined) {
				if (!Array.isArray(expected.in) || !expected.in.includes(actual))
					return false;
			}
			if (expected.inIgnoreCase !== undefined) {
				if (typeof actual !== "string" || !Array.isArray(expected.inIgnoreCase)) {
					return false;
				}
				const needle = actual.toLowerCase();
				const hit = expected.inIgnoreCase.some(
					(item) => typeof item === "string" && item.toLowerCase() === needle,
				);
				if (!hit) return false;
			}
			if (expected.contains !== undefined) {
				if (
					typeof actual !== "string" ||
					!actual.includes(expected.contains)
				) {
					return false;
				}
			}
			continue;
		}
		if (actual !== expected) return false;
	}
	return true;
}

/**
 * 简单双大括号模板渲染：支持 {{event.domain}}、{{event.type}}、{{event.subject}}、
 * {{event.severity}}、{{event.source}}、{{event.payload.xxx}}、{{event.payloadJson}}。
 */
export function renderPromptTemplate(
	template: string,
	event: DomainEventInfo,
): string {
	return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
		if (key === "event.id") return event.id;
		if (key === "event.domain") return event.domain;
		if (key === "event.type") return event.type;
		if (key === "event.source") return event.source;
		if (key === "event.severity") return event.severity;
		if (key === "event.subject") return event.subject ?? "";
		if (key === "event.correlationId") return event.correlationId;
		if (key === "event.occurredAt") return event.occurredAt;
		if (key === "event.payloadJson") return JSON.stringify(event.payload);
		if (key.startsWith("event.payload.")) {
			const val = resolveEventField(event, key.slice("event.".length));
			if (val === undefined || val === null) return "";
			return typeof val === "object" ? JSON.stringify(val) : String(val);
		}
		return "";
	});
}

// ── 通知安全模板引擎（零依赖、无 eval，ADR-0082） ──

function splitOutsideQuotes(input: string, delimiter: string): string[] {
	const parts: string[] = [];
	let current = "";
	let quote: string | null = null;
	for (let i = 0; i < input.length; i += 1) {
		const ch = input[i];
		if (quote) {
			current += ch;
			if (ch === quote && input[i - 1] !== "\\") {
				quote = null;
			}
			continue;
		}
		if (ch === "\"" || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (input.startsWith(delimiter, i)) {
			parts.push(current);
			current = "";
			i += delimiter.length - 1;
			continue;
		}
		current += ch;
	}
	parts.push(current);
	return parts;
}

function parseStringLiteral(expr: string): string | null {
	const trimmed = expr.trim();
	if (
		trimmed.length >= 2 &&
		((trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
			(trimmed.startsWith("'") && trimmed.endsWith("'")))
	) {
		return trimmed
			.slice(1, -1)
			.replace(/\\(["'\\])/g, "$1")
			.replace(/\\n/g, "\n");
	}
	return null;
}

function resolveTemplatePath(event: DomainEventInfo, rawPath: string): unknown {
	const path = rawPath.trim();
	if (!path) return undefined;
	if (path === "event.id") return event.id;
	if (path === "event.domain") return event.domain;
	if (path === "event.type") return event.type;
	if (path === "event.source") return event.source;
	if (path === "event.severity") return event.severity;
	if (path === "event.subject") return event.subject ?? undefined;
	if (path === "event.correlationId") return event.correlationId;
	if (path === "event.causationId") return event.causationId ?? undefined;
	if (path === "event.hopCount") return event.hopCount;
	if (path === "event.occurredAt") return event.occurredAt;
	if (path === "event.createdAt") return event.createdAt;
	if (path === "event.payloadJson") return JSON.stringify(event.payload);
	if (path.startsWith("event.payload.")) {
		return resolveEventField(event, path.slice("event.".length));
	}
	if (path.startsWith("payload.")) {
		return resolveEventField(event, path);
	}
	return undefined;
}

function formatDurationZh(seconds: number): string {
	const total = Math.floor(seconds);
	if (total < 60) return `${total}秒`;
	if (total < 3600) {
		const m = Math.floor(total / 60);
		const s = total % 60;
		return s > 0 ? `${m}分${s}秒` : `${m}分`;
	}
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	if (s > 0) return `${h}小时${m}分${s}秒`;
	if (m > 0) return `${h}小时${m}分`;
	return `${h}小时`;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function formatLocalTime(raw: unknown, withDate: boolean): string {
	const d =
		typeof raw === "number" ? new Date(raw) : new Date(String(raw));
	if (Number.isNaN(d.getTime())) {
		return String(raw);
	}
	const hh = pad2(d.getHours());
	const mm = pad2(d.getMinutes());
	const ss = pad2(d.getSeconds());
	if (!withDate) return `${hh}:${mm}:${ss}`;
	const yyyy = d.getFullYear();
	const mo = pad2(d.getMonth() + 1);
	const dd = pad2(d.getDate());
	return `${yyyy}-${mo}-${dd} ${hh}:${mm}:${ss}`;
}

function applyTemplatePipe(
	value: unknown,
	pipe: string,
	maps?: Record<string, Record<string, string>>,
): unknown {
	if (value === undefined || value === null) return undefined;
	const p = pipe.trim();
	if (!p) return value;
	if (p === "lower") return String(value).toLowerCase();
	if (p === "upper") return String(value).toUpperCase();
	if (p === "trim") return String(value).trim();
	if (p === "duration") {
		const num = typeof value === "number" ? value : Number(value);
		if (!Number.isFinite(num) || num < 0) return undefined;
		return formatDurationZh(num);
	}
	if (p === "time") return formatLocalTime(value, false);
	if (p === "time:datetime") return formatLocalTime(value, true);
	if (p.startsWith("map:")) {
		const tableName = p.slice("map:".length).trim();
		const table = maps?.[tableName];
		if (!table) return undefined;
		const key = String(value);
		if (Object.prototype.hasOwnProperty.call(table, key)) {
			return table[key];
		}
		const lowerKey = key.toLowerCase();
		for (const [k, v] of Object.entries(table)) {
			if (k.toLowerCase() === lowerKey) {
				return v;
			}
		}
		return undefined;
	}
	return undefined;
}

function evaluateTemplateExpression(
	expr: string,
	event: DomainEventInfo,
	maps?: Record<string, Record<string, string>>,
): unknown {
	const branches = splitOutsideQuotes(expr, "??");
	for (const branch of branches) {
		const trimmed = branch.trim();
		if (!trimmed) continue;
		const literal = parseStringLiteral(trimmed);
		if (literal !== null) {
			if (literal !== "") return literal;
			continue;
		}
		const segments = splitOutsideQuotes(trimmed, "|");
		let current = resolveTemplatePath(event, segments[0] ?? "");
		for (let i = 1; i < segments.length; i += 1) {
			current = applyTemplatePipe(current, segments[i] ?? "", maps);
		}
		if (current !== undefined && current !== null && current !== "") {
			return current;
		}
	}
	return undefined;
}

function isTemplateTruthy(val: unknown): boolean {
	if (val === undefined || val === null || val === false || val === 0 || val === "") {
		return false;
	}
	return true;
}

function renderIfBlocks(
	template: string,
	event: DomainEventInfo,
	maps?: Record<string, Record<string, string>>,
): string {
	let result = template;
	// 从最内层 {{#if ...}}...{{/if}} 开始逐层展开，安全无回溯风险
	const innerIfRe = /\{\{#if\s+([\s\S]*?)\}\}((?:(?!\{\{#if\b)[\s\S])*?)\{\{\/if\}\}/;
	let guard = 0;
	while (guard < 64) {
		const match = innerIfRe.exec(result);
		if (!match) break;
		guard += 1;
		const condExpr = match[1] ?? "";
		const body = match[2] ?? "";
		const elseParts = body.split(/\{\{else\}\}/);
		const trueBranch = elseParts[0] ?? "";
		const falseBranch = elseParts.slice(1).join("{{else}}");
		const condVal = evaluateTemplateExpression(condExpr, event, maps);
		const replacement = isTemplateTruthy(condVal) ? trueBranch : falseBranch;
		result =
			result.slice(0, match.index) +
			replacement +
			result.slice(match.index + match[0].length);
	}
	return result;
}

export function renderNotificationTemplate(
	template: string,
	event: DomainEventInfo,
	maps?: Record<string, Record<string, string>>,
): string {
	if (!template) return "";
	try {
		const expanded = renderIfBlocks(template, event, maps);
		return expanded.replace(/\{\{([\s\S]*?)\}\}/g, (_m, expr: string) => {
			if (expr.trim().startsWith("#") || expr.trim().startsWith("/")) {
				return "";
			}
			const val = evaluateTemplateExpression(expr, event, maps);
			if (val === undefined || val === null) return "";
			return typeof val === "object" ? JSON.stringify(val) : String(val);
		});
	} catch {
		return "";
	}
}
