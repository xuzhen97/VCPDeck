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
