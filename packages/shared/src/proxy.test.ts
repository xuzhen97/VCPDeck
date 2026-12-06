import { describe, expect, it } from "vitest";
import {
	buildOutboundProxyEnv,
	buildOutboundProxyUrl,
	parseOutboundProxyCreateInput,
	parseOutboundProxyTestInput,
	parseOutboundProxyUpdateInput,
	redactProxyUrl,
} from "./proxy.js";

describe("shared proxy contracts", () => {
	it("validates create input and rejects password without username", () => {
		const valid = parseOutboundProxyCreateInput({
			slug: "hk_node",
			name: "香港节点",
			protocol: "socks5",
			host: "127.0.0.1",
			port: "7890",
			username: "u1",
			password: "p@1",
		});
		expect(valid).toEqual({
			slug: "hk_node",
			name: "香港节点",
			description: "",
			protocol: "socks5",
			host: "127.0.0.1",
			port: 7890,
			username: "u1",
			password: "p@1",
			enabled: true,
		});

		expect(() =>
			parseOutboundProxyCreateInput({
				slug: "bad",
				name: "bad",
				protocol: "http",
				host: "http://127.0.0.1",
				port: 7890,
			}),
		).toThrow();

		expect(() =>
			parseOutboundProxyCreateInput({
				slug: "bad2",
				name: "bad2",
				protocol: "http",
				host: "127.0.0.1",
				port: 7890,
				password: "only-password",
			}),
		).toThrow();
	});

	it("builds socks5h URL with encoded credentials and redacts secrets", () => {
		const url = buildOutboundProxyUrl({
			protocol: "socks5",
			host: "proxy.example.com",
			port: 1080,
			username: "alice@vcp",
			password: "p:w/d",
		});
		expect(url).toBe("socks5h://alice%40vcp:p%3Aw%2Fd@proxy.example.com:1080");
		expect(redactProxyUrl(url)).toBe(
			"socks5h://***:***@proxy.example.com:1080",
		);
		expect(buildOutboundProxyEnv(url)).toEqual({
			HTTP_PROXY: url,
			HTTPS_PROXY: url,
			ALL_PROXY: url,
		});
	});

	it("parses update and test inputs safely", () => {
		const patch = parseOutboundProxyUpdateInput({
			enabled: false,
			password: null,
		});
		expect(patch).toEqual({ enabled: false, password: null });

		expect(parseOutboundProxyTestInput(undefined)).toEqual({});
		expect(
			parseOutboundProxyTestInput({ targetUrl: "https://oauth2.googleapis.com/token" }),
		).toEqual({ targetUrl: "https://oauth2.googleapis.com/token" });
		expect(() =>
			parseOutboundProxyTestInput({ targetUrl: "ftp://example.com" }),
		).toThrow();
	});
});
