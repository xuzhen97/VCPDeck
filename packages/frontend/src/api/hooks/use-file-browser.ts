import type {
	FileEntry,
	FileExecutionContext,
	FileRootsResult,
	FileShortcut,
} from "@vcpdeck/shared";
import { useCallback, useEffect, useState } from "react";
import { useSdk } from "@/api/context";

/** 解析用户直接输入的绝对/相对路径为 `(rootDir, relativePath)`。 */
export function resolveInputNavigation(
	rawInput: string,
	roots: string[],
	currentRoot?: string,
): { rootDir: string; path: string } | null {
	const trimmed = rawInput.trim();
	if (!trimmed) return null;

	// Windows 盘符绝对路径：如 D:\work\app 或 D:/
	const winDriveMatch = /^([a-zA-Z]:)(?:[\\/](.*))?$/.exec(trimmed);
	if (winDriveMatch) {
		const drivePrefix = `${winDriveMatch[1]!.toUpperCase()}\\`;
		const matchedRoot =
			roots.find((r) => r.toUpperCase() === drivePrefix) ?? drivePrefix;
		const rest = (winDriveMatch[2] ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
		return {
			rootDir: matchedRoot,
			path: rest || ".",
		};
	}

	// POSIX 绝对路径：如 /etc/nginx 或 /
	if (trimmed.startsWith("/")) {
		const normalized = trimmed.replace(/\/+/g, "/");
		const matchedRoot = roots.includes("/") ? "/" : (currentRoot ?? roots[0] ?? "/");
		if (matchedRoot === "/") {
			const rel = normalized.replace(/^\/+|\/+$/g, "");
			return { rootDir: "/", path: rel || "." };
		}
		if (normalized === matchedRoot || normalized.startsWith(`${matchedRoot}/`)) {
			const rel = normalized.slice(matchedRoot.length).replace(/^\/+|\/+$/g, "");
			return { rootDir: matchedRoot, path: rel || "." };
		}
		return null;
	}

	if (!currentRoot) return null;
	const rel = trimmed.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	return { rootDir: currentRoot, path: rel || "." };
}

/** 管理 `file.roots` 驱动的远程文件浏览状态（支持自动选根、快捷入口与超管上下文）。 */
export function useFileBrowser(clientId: string) {
	const sdk = useSdk();
	const [roots, setRoots] = useState<string[]>([]);
	const [shortcuts, setShortcuts] = useState<FileShortcut[]>([]);
	const [executionContext, setExecutionContext] = useState<
		FileExecutionContext | undefined
	>();
	const [selectedRoot, setSelectedRoot] = useState<string>();
	const [path, setPath] = useState(".");
	const [entries, setEntries] = useState<FileEntry[]>([]);
	const [selectedEntry, setSelectedEntry] = useState<FileEntry>();
	const [showHidden, setShowHidden] = useState(true);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<unknown>();
	const [revision, setRevision] = useState(0);

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setSelectedRoot(undefined);
		setPath(".");
		const fetchRoots: Promise<FileRootsResult> =
			typeof sdk.files.rootsInfo === "function"
				? sdk.files.rootsInfo(clientId, controller.signal)
				: sdk.files
						.roots(clientId, controller.signal)
						.then((list) => ({ roots: list }));

		fetchRoots
			.then((info) => {
				setRoots(info.roots);
				setShortcuts(info.shortcuts ?? []);
				setExecutionContext(info.executionContext);
				if (info.roots.length > 0) {
					setSelectedRoot((current) => current ?? info.roots[0]);
				} else {
					setLoading(false);
				}
			})
			.catch((reason: unknown) => {
				if (!controller.signal.aborted) {
					setError(reason);
					setLoading(false);
				}
			});
		return () => controller.abort();
	}, [clientId, sdk]);

	useEffect(() => {
		if (!selectedRoot) return;
		const controller = new AbortController();
		setLoading(true);
		setError(undefined);
		sdk.files
			.list(clientId, selectedRoot, path, controller.signal)
			.then((result) => {
				setEntries(result.entries);
				if (result.executionContext) {
					setExecutionContext(result.executionContext);
				}
				setSelectedEntry(undefined);
			})
			.catch((reason: unknown) => {
				if (!controller.signal.aborted) setError(reason);
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [clientId, path, revision, sdk, selectedRoot]);

	const selectRoot = useCallback((root: string, nextPath = ".") => {
		setSelectedRoot(root);
		setPath(nextPath);
	}, []);

	const navigateAbsolute = useCallback(
		(rawInput: string): boolean => {
			const resolved = resolveInputNavigation(rawInput, roots, selectedRoot);
			if (!resolved) return false;
			setSelectedRoot(resolved.rootDir);
			setPath(resolved.path);
			setRevision((value) => value + 1);
			return true;
		},
		[roots, selectedRoot],
	);

	const enter = useCallback(
		(name: string) =>
			setPath((current) => (current === "." ? name : `${current}/${name}`)),
		[],
	);
	const up = useCallback(
		() =>
			setPath((current) =>
				current === "." || !current.includes("/")
					? "."
					: current.slice(0, current.lastIndexOf("/")),
			),
		[],
	);
	const goTo = useCallback((nextPath: string) => setPath(nextPath), []);
	const refresh = useCallback(() => setRevision((value) => value + 1), []);

	return {
		roots,
		shortcuts,
		executionContext,
		selectedRoot,
		path,
		entries,
		selectedEntry,
		showHidden,
		setShowHidden,
		loading,
		error,
		selectRoot,
		navigateAbsolute,
		enter,
		up,
		goTo,
		refresh,
		select: setSelectedEntry,
	};
}
