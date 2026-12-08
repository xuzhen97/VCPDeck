/** Chrome Extension Manifest V3 最小类型声明（零外部 @types/chrome 依赖）。 */

interface ChromeStorageArea {
	get(
		keys?: string | string[] | Record<string, unknown> | null,
	): Promise<Record<string, unknown>>;
	set(items: Record<string, unknown>): Promise<void>;
	remove(keys: string | string[]): Promise<void>;
}

interface ChromeMessageSender {
	id?: string;
	url?: string;
	tab?: { id?: number; url?: string };
}

declare namespace chrome {
	namespace storage {
		const local: ChromeStorageArea;
	}

	namespace runtime {
		const id: string;
		function getManifest(): { version: string; name: string };
		function sendMessage<T = unknown>(message: unknown): Promise<T>;
		const onMessage: {
			addListener(
				callback: (
					message: unknown,
					sender: ChromeMessageSender,
					sendResponse: (response?: unknown) => void,
				) => boolean | undefined | void,
			): void;
		};
	}

	namespace permissions {
		function contains(permissions: {
			permissions?: string[];
			origins?: string[];
		}): Promise<boolean>;
		function request(permissions: {
			permissions?: string[];
			origins?: string[];
		}): Promise<boolean>;
	}
}
