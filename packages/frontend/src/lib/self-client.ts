import { useCallback, useEffect, useState } from "react";

/** 浏览器侧本机置顶记录（ADR-0078）：仅保存在当前浏览器的 localStorage，不作为安全或跨浏览器事实源。 */
export interface SelfClientPin {
	clientId: string;
	name?: string;
}

const STORAGE_PREFIX = "vcpdeck:self-client:";
const CHANGE_EVENT = "vcpdeck:self-client-changed";

function storageKey(identityId?: string): string {
	return `${STORAGE_PREFIX}${identityId && identityId.trim().length > 0 ? identityId.trim() : "default"}`;
}

function getStorage(): Storage | null {
	try {
		return typeof window !== "undefined" ? window.localStorage : null;
	} catch {
		return null;
	}
}

/** 读取当前浏览器为指定 Identity 固定的本机 Client。 */
export function readSelfClientPin(identityId?: string): SelfClientPin | null {
	const storage = getStorage();
	if (!storage) return null;
	const raw = storage.getItem(storageKey(identityId));
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		const clientId = (parsed as { clientId?: unknown }).clientId;
		if (typeof clientId !== "string" || clientId.trim().length === 0 || clientId.trim().length > 128) {
			return null;
		}
		const name = (parsed as { name?: unknown }).name;
		return typeof name === "string" && name.trim().length > 0
			? { clientId: clientId.trim(), name: name.trim() }
			: { clientId: clientId.trim() };
	} catch {
		return null;
	}
}

/** 保存或清除当前浏览器为指定 Identity 固定的本机 Client，并通知同页组件同步。 */
export function saveSelfClientPin(pin: SelfClientPin | null, identityId?: string): void {
	const storage = getStorage();
	const key = storageKey(identityId);
	if (storage) {
		if (pin && pin.clientId.trim().length > 0) {
			const normalized: SelfClientPin =
				pin.name && pin.name.trim().length > 0
					? { clientId: pin.clientId.trim(), name: pin.name.trim() }
					: { clientId: pin.clientId.trim() };
			storage.setItem(key, JSON.stringify(normalized));
		} else {
			storage.removeItem(key);
		}
	}
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { identityId: identityId ?? "" } }));
	}
}

/** 订阅当前浏览器的本机 Client 置顶状态。 */
export function useSelfClientPin(identityId?: string) {
	const [pin, setPin] = useState<SelfClientPin | null>(() => readSelfClientPin(identityId));

	useEffect(() => {
		setPin(readSelfClientPin(identityId));
		if (typeof window === "undefined") return;
		const key = storageKey(identityId);
		const sync = () => setPin(readSelfClientPin(identityId));
		const onStorage = (event: StorageEvent) => {
			if (event.key === null || event.key === key) sync();
		};
		window.addEventListener(CHANGE_EVENT, sync);
		window.addEventListener("storage", onStorage);
		return () => {
			window.removeEventListener(CHANGE_EVENT, sync);
			window.removeEventListener("storage", onStorage);
		};
	}, [identityId]);

	const updatePin = useCallback(
		(next: SelfClientPin | null) => {
			saveSelfClientPin(next, identityId);
		},
		[identityId],
	);

	return { selfPin: pin, setSelfPin: updatePin };
}
