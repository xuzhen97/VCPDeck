import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { runProxiesCommand } from "./proxies-command.js";

describe("cli proxies command", () => {
	it("outputs raw proxy url and powershell env cleanly for external reuse", async () => {
		const logs: string[] = [];
		const fakeClient = {
			proxies: {
				resolve: vi.fn(async () => ({
					id: "p1",
					slug: "hk",
					name: "HK",
					protocol: "socks5",
					host: "127.0.0.1",
					port: 7890,
					username: "u",
					password: "p's",
					url: "socks5h://u:p's@127.0.0.1:7890",
					env: {
						HTTP_PROXY: "socks5h://u:p's@127.0.0.1:7890",
						HTTPS_PROXY: "socks5h://u:p's@127.0.0.1:7890",
						ALL_PROXY: "socks5h://u:p's@127.0.0.1:7890",
					},
				})),
			},
		};

		await runProxiesCommand("url", ["hk"], {
			client: fakeClient as never,
			log: (m) => logs.push(m),
		});
		expect(logs).toEqual(["socks5h://u:p's@127.0.0.1:7890"]);

		logs.length = 0;
		await runProxiesCommand("env", ["hk", "--shell=powershell"], {
			client: fakeClient as never,
			log: (m) => logs.push(m),
		});
		expect(logs[0]).toContain("$env:HTTPS_PROXY = 'socks5h://u:p''s@127.0.0.1:7890'");
	});

	it("reads password from non-TTY stdin and blocks plaintext --password", async () => {
		const fakeClient = {
			proxies: {
				create: vi.fn(async (input: any) => ({ ...input, id: "p1" })),
			},
		};
		await expect(
			runProxiesCommand(
				"add",
				["--slug=hk", "--name=HK", "--protocol=http", "--host=127.0.0.1", "--port=7890", "--password=bad"],
				{ client: fakeClient as never, log: () => {} },
			),
		).rejects.toThrow("禁止通过命令行 --password");

		const logs: string[] = [];
		await runProxiesCommand(
			"add",
			[
				"--slug=hk",
				"--name=HK",
				"--protocol=socks5",
				"--host=127.0.0.1",
				"--port=7890",
				"--username=u1",
				"--password-stdin",
				"--json",
			],
			{
				client: fakeClient as never,
				stdin: Readable.from(["secret-pass\n"]),
				stdinIsTTY: false,
				log: (m) => logs.push(m),
			},
		);
		expect(fakeClient.proxies.create).toHaveBeenCalledWith(
			expect.objectContaining({
				slug: "hk",
				protocol: "socks5",
				username: "u1",
				password: "secret-pass",
			}),
		);
	});
});
