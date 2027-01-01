import { describe, expect, it } from "vitest";
import {
	SolidifiedScriptProtocolError,
	parseSolidifiedScriptApproveInput,
	parseSolidifiedScriptProposeInput,
	parseSolidifiedScriptRollbackInput,
	parseSolidifiedScriptRunInput,
	parseSolidifiedScriptVerifyInput,
} from "./solidified-script.js";

describe("solidified-script contracts", () => {
	it("接受合法的固化草案与各阶段入参", () => {
		const proposed = parseSolidifiedScriptProposeInput({
			agentSpecId: "ba_1",
			slug: "fetch-bili-feed",
			name: "拉取B站更新",
			runtime: "python3",
			sourceCode: "import sys, json\nprint(json.dumps({'ok': True}))\n",
			verifyArgs: { uid: "123" },
			autoVerify: true,
		});
		expect(proposed.runtime).toBe("python3");
		expect(parseSolidifiedScriptVerifyInput({ args: { uid: "1" } }).args).toEqual({
			uid: "1",
		});
		expect(parseSolidifiedScriptApproveInput({ version: 2 }).version).toBe(2);
		expect(
			parseSolidifiedScriptRollbackInput({ targetVersion: 1 }).targetVersion,
		).toBe(1);
		expect(parseSolidifiedScriptRunInput({ timeoutSeconds: 30 }).timeoutSeconds).toBe(
			30,
		);
	});

	it("拒绝未知字段、非法运行时与空源码", () => {
		expect(() =>
			parseSolidifiedScriptProposeInput({
				agentSpecId: "ba_1",
				slug: "x",
				name: "X",
				runtime: "ruby",
				sourceCode: "puts 1",
			}),
		).toThrow(SolidifiedScriptProtocolError);

		expect(() =>
			parseSolidifiedScriptProposeInput({
				agentSpecId: "ba_1",
				slug: "x",
				name: "X",
				runtime: "node",
				sourceCode: "   ",
			}),
		).toThrow(SolidifiedScriptProtocolError);

		expect(() =>
			parseSolidifiedScriptRollbackInput({ targetVersion: 0 }),
		).toThrow(SolidifiedScriptProtocolError);
	});
});
