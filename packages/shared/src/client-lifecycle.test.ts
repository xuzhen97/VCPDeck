import { describe, expect, it } from "vitest";
import {
	CLIENT_PRUNE_OFFLINE_DAYS_MAX,
	CLIENT_PRUNE_OFFLINE_DAYS_MIN,
	ClientLifecycleProtocolError,
	parseClientListStatus,
	parseClientPruneInput,
	parseClientRetireInput,
} from "./client-lifecycle.js";

describe("parseClientListStatus", () => {
	it("缺省返回 undefined", () => {
		expect(parseClientListStatus(undefined)).toBeUndefined();
		expect(parseClientListStatus(null)).toBeUndefined();
		expect(parseClientListStatus("")).toBeUndefined();
	});

	it("接受全部合法状态值", () => {
		expect(parseClientListStatus("online")).toBe("online");
		expect(parseClientListStatus("offline")).toBe("offline");
		expect(parseClientListStatus("all")).toBe("all");
		expect(parseClientListStatus("retired")).toBe("retired");
	});

	it("未知值抛出协议错误，不宽松猜测", () => {
		expect(() => parseClientListStatus("RETIRED")).toThrow(
			ClientLifecycleProtocolError,
		);
		expect(() => parseClientListStatus(42)).toThrow(
			ClientLifecycleProtocolError,
		);
	});
});

describe("parseClientRetireInput", () => {
	it("空输入返回空对象（fail closed 语义由 Server 补充）", () => {
		expect(parseClientRetireInput(undefined)).toEqual({});
		expect(parseClientRetireInput({})).toEqual({});
	});

	it("保留布尔 cleanupResources 并裁剪 reason", () => {
		expect(
			parseClientRetireInput({ cleanupResources: true, reason: "  机器报废  " }),
		).toEqual({ cleanupResources: true, reason: "机器报废" });
		expect(parseClientRetireInput({ cleanupResources: false })).toEqual({
			cleanupResources: false,
		});
	});

	it("reason 显式 null 表示清除备注", () => {
		expect(parseClientRetireInput({ reason: null })).toEqual({});
	});

	it("reason 超过 200 字符拒绝", () => {
		expect(() => parseClientRetireInput({ reason: "x".repeat(201) })).toThrow(
			ClientLifecycleProtocolError,
		);
	});

	it("非法类型直接拒绝", () => {
		expect(() => parseClientRetireInput("retire")).toThrow(
			ClientLifecycleProtocolError,
		);
		expect(() => parseClientRetireInput({ cleanupResources: "yes" })).toThrow(
			ClientLifecycleProtocolError,
		);
		expect(() => parseClientRetireInput({ reason: 1 })).toThrow(
			ClientLifecycleProtocolError,
		);
	});
});

describe("parseClientPruneInput", () => {
	it("offlineDays 必须为范围内整数", () => {
		expect(parseClientPruneInput({ offlineDays: 30 })).toEqual({
			offlineDays: 30,
		});
		expect(
			parseClientPruneInput({ offlineDays: CLIENT_PRUNE_OFFLINE_DAYS_MIN }),
		).toEqual({ offlineDays: 1 });
		expect(() =>
			parseClientPruneInput({ offlineDays: CLIENT_PRUNE_OFFLINE_DAYS_MAX }),
		).not.toThrow();
		expect(() => parseClientPruneInput({ offlineDays: 0 })).toThrow(
			ClientLifecycleProtocolError,
		);
		expect(() => parseClientPruneInput({ offlineDays: 1.5 })).toThrow(
			ClientLifecycleProtocolError,
		);
		expect(() => parseClientPruneInput({})).toThrow(
			ClientLifecycleProtocolError,
		);
	});

	it("clientIds 校验非空字符串并拒绝重复", () => {
		expect(
			parseClientPruneInput({ offlineDays: 7, clientIds: [" a ", "b"] }),
		).toEqual({ offlineDays: 7, clientIds: ["a", "b"] });
		expect(() =>
			parseClientPruneInput({ offlineDays: 7, clientIds: ["a", "a"] }),
		).toThrow(ClientLifecycleProtocolError);
		expect(() =>
			parseClientPruneInput({ offlineDays: 7, clientIds: ["a", ""] }),
		).toThrow(ClientLifecycleProtocolError);
	});

	it("透传 cleanupResources 与 reason 校验", () => {
		expect(
			parseClientPruneInput({
				offlineDays: 7,
				cleanupResources: true,
				reason: "批量清理",
			}),
		).toEqual({
			offlineDays: 7,
			cleanupResources: true,
			reason: "批量清理",
		});
		expect(() =>
			parseClientPruneInput({ offlineDays: 7, reason: 1 }),
		).toThrow(ClientLifecycleProtocolError);
	});
});
