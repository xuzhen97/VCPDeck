import { describe, expect, it } from "vitest";
import {
	isAllowedOAuthRedirectUri,
	parseMcpOAuthConfigUpdateInput,
} from "./mcp-oauth.js";

describe("shared mcp-oauth contracts", () => {
	it("validates allowed redirect URIs strictly", () => {
		expect(
			isAllowedOAuthRedirectUri(
				"https://oauth-redirect.googleusercontent.com/r/abc",
			),
		).toBe(true);
		expect(isAllowedOAuthRedirectUri("http://127.0.0.1:41234/callback")).toBe(
			true,
		);
		expect(isAllowedOAuthRedirectUri("http://localhost:3000/cb")).toBe(true);
		expect(isAllowedOAuthRedirectUri("http://evil.example.com/cb")).toBe(false);
		expect(isAllowedOAuthRedirectUri("javascript:alert(1)")).toBe(false);
		expect(isAllowedOAuthRedirectUri("https://a.example/cb#frag")).toBe(false);
	});

	it("validates oauth config update input", () => {
		const parsed = parseMcpOAuthConfigUpdateInput({
			enabled: true,
			publicOrigin: "https://vcpdeck.xuzhen97.top/extra",
			allowDynamicRegistration: true,
			accessTokenTtlSec: 3600,
			refreshTokenTtlSec: 86400,
			googleEnabled: true,
			googleClientId: "123.apps.googleusercontent.com",
			googleAllowedEmails: [
				{ email: "User@Example.com", identityId: "id-admin" },
				{ email: "user@example.com", identityId: "id-admin" },
			],
			googleProxyId: "proxy-1",
		});
		expect(parsed.publicOrigin).toBe("https://vcpdeck.xuzhen97.top");
		expect(parsed.googleAllowedEmails).toEqual([
			{ email: "user@example.com", identityId: "id-admin" },
		]);
		expect(parsed.googleProxyId).toBe("proxy-1");

		expect(() =>
			parseMcpOAuthConfigUpdateInput({ accessTokenTtlSec: 10 }),
		).toThrow();
	});
});
