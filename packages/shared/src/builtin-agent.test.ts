import { describe, expect, it } from "vitest";
import {
	BuiltinAgentProtocolError,
	parseBuiltinAgentSpecCreateInput,
	parseBuiltinAgentSpecUpdateInput,
	parseBuiltinAgentStateSetInput,
	parseBuiltinAgentSteerInput,
	validateCronExpression,
} from "./builtin-agent.js";

describe("builtin-agent contracts", () => {
	it("校验 5 段 Cron 表达式", () => {
		expect(validateCronExpression("*/15   *  * * 1-5")).toBe("*/15 * * * 1-5");
		expect(() => validateCronExpression("* * * *")).toThrow(
			BuiltinAgentProtocolError,
		);
		expect(() => validateCronExpression("60 * * * *")).toThrow(
			BuiltinAgentProtocolError,
		);
	});

	it("要求 machine 作用域必须提供 targetClientId", () => {
		expect(() =>
			parseBuiltinAgentSpecCreateInput({
				slug: "disk-guard",
				name: "磁盘巡检",
				scope: "machine",
				modelProfileId: "llm_1",
			}),
		).toThrow(BuiltinAgentProtocolError);

		const globalSpec = parseBuiltinAgentSpecCreateInput({
			slug: "bili-radar",
			name: "B站雷达",
			scope: "global",
			scriptRunnerClientId: "c1",
			modelProfileId: "llm_1",
			scheduleCron: "0 */2 * * *",
			scheduleEnabled: true,
			toolPolicy: { allowNotify: true, mcpTools: ["vcp__UrlFetch*"] },
		});
		expect(globalSpec.scope).toBe("global");
		expect(globalSpec.scheduleCron).toBe("0 */2 * * *");
	});

	it("校验状态 KV 键名与 steer 正文", () => {
		const kv = parseBuiltinAgentStateSetInput({
			key: "cursor:bili:last_bvid",
			value: { bvid: "BV1xx" },
		});
		expect(kv.key).toBe("cursor:bili:last_bvid");
		expect(() =>
			parseBuiltinAgentStateSetInput({ key: "bad key!", value: 1 }),
		).toThrow(BuiltinAgentProtocolError);
		expect(() => parseBuiltinAgentSteerInput({ message: "   " })).toThrow(
			BuiltinAgentProtocolError,
		);
		expect(() => parseBuiltinAgentSpecUpdateInput({})).toThrow(
			BuiltinAgentProtocolError,
		);
	});
});
