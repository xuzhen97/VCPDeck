import { isBridgeRequest } from "../protocol.js";
import { BridgeStorage } from "../storage.js";
import { BridgeServiceController } from "./bridge-client.js";

const storage = new BridgeStorage(chrome.storage.local);
const controller = new BridgeServiceController({ storage });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (!isBridgeRequest(message)) return undefined;

	// 仅允许本扩展 Popup 页面读取完整配置（含 bearerToken）或修改全局设置
	if (
		message.type === "vcp:get-popup-config" ||
		message.type === "vcp:save-settings" ||
		message.type === "vcp:test-connection"
	) {
		const fromExtensionPage =
			typeof sender.url === "string" &&
			sender.url.startsWith(`chrome-extension://${chrome.runtime.id}/`);
		if (!fromExtensionPage) {
			sendResponse({
				ok: false,
				code: "FORBIDDEN",
				error: "仅扩展设置页允许访问凭据配置接口",
			});
			return false;
		}
	}

	void controller
		.handle(message)
		.then((res) => sendResponse(res))
		.catch((err) =>
			sendResponse({
				ok: false,
				code: "INTERNAL_ERROR",
				error: err instanceof Error ? err.message : String(err),
			}),
		);
	return true;
});
