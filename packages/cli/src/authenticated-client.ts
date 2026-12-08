import { VcpDeckClient } from "@vcpdeck/sdk";
import type { ResolvedEnvironment } from "./environment.js";

const clientEnvironmentMap = new WeakMap<VcpDeckClient, ResolvedEnvironment>();

/** 查询已认证客户端绑定的环境元数据（仅在通过 createAuthenticatedClient 创建时存在）。 */
export function getClientEnvironmentMeta(
	client: VcpDeckClient,
): ResolvedEnvironment | undefined {
	return clientEnvironmentMap.get(client);
}

/** 按已解析环境创建 SDK 客户端；Bearer 直接代表身份，密码仅保留兼容登录。 */
export async function createAuthenticatedClient(
	environment: ResolvedEnvironment,
): Promise<VcpDeckClient> {
	if (!environment.credentials) throw new Error("环境凭据未解析");
	let sdk: VcpDeckClient;
	if (environment.credentials.type === "bearer") {
		sdk = new VcpDeckClient({
			baseUrl: environment.server,
			auth: { type: "bearer", token: environment.credentials.token },
		});
	} else {
		const loginClient = new VcpDeckClient({
			baseUrl: environment.server,
			auth: { type: "cookie" },
		});
		const { cookie } = await loginClient.auth.loginSession({
			username: environment.credentials.username,
			password: environment.credentials.password,
		});
		sdk = new VcpDeckClient({
			baseUrl: environment.server,
			auth: { type: "cookie", cookie },
		});
	}
	clientEnvironmentMap.set(sdk, environment);
	return sdk;
}
