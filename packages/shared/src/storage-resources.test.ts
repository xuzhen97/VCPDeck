import { describe, expect, it } from "vitest";
import {
	StorageResourceProtocolError,
	classifyStorageMimeCategory,
	isStoragePreviewable,
	parseBatchDeleteStorageResourcesRequest,
	parseBatchRevokeStorageSharesRequest,
	parseBatchUpdateStorageResourcesRequest,
	parseCleanupReleaseVersionsRequest,
	parsePurgeInactiveStorageSharesRequest,
	parseStorageGcPreviewOptions,
	parseStorageGcRunRequest,
	parseStorageNamespace,
	parseStorageResourceListQuery,
	parseStorageTags,
	parseUpdateStorageResourceRequest,
} from "./storage-resources.js";

describe("storage-resources contracts", () => {
	it("classifies media categories and previewability consistently", () => {
		expect(classifyStorageMimeCategory("image/png", "a.bin")).toBe("image");
		expect(classifyStorageMimeCategory(null, "clip.MP4")).toBe("video");
		expect(classifyStorageMimeCategory(null, "track.mp3")).toBe("audio");
		expect(classifyStorageMimeCategory(null, "report.pdf")).toBe("document");
		expect(classifyStorageMimeCategory(null, "bundle.tar.gz")).toBe("archive");
		expect(classifyStorageMimeCategory(null, "unknown.xyz")).toBe("other");

		expect(isStoragePreviewable("photo.WEBP")).toBe(true);
		expect(isStoragePreviewable("release.tar.gz")).toBe(false);
	});

	it("validates namespaces and deduplicates tags", () => {
		expect(parseStorageNamespace("  My_Bucket-01 ")).toBe("my_bucket-01");
		expect(() => parseStorageNamespace("bad/space")).toThrow(
			StorageResourceProtocolError,
		);
		expect(parseStorageTags([" a ", "b", "a", ""])).toEqual(["a", "b"]);
		expect(() => parseStorageTags("not-array")).toThrow(
			StorageResourceProtocolError,
		);
	});

	it("parses list query and rejects unknown parameters", () => {
		expect(
			parseStorageResourceListQuery({
				q: "  report ",
				namespace: "Logs",
				category: "document",
				pinned: "true",
				page: "2",
				pageSize: "50",
			}),
		).toEqual({
			q: "report",
			namespace: "logs",
			category: "document",
			pinned: true,
			sortBy: "createdAt",
			sortOrder: "desc",
			page: 2,
			pageSize: 50,
		});

		expect(() =>
			parseStorageResourceListQuery({ unknownKey: "x" }),
		).toThrow(StorageResourceProtocolError);
		expect(() =>
			parseStorageResourceListQuery({ category: "invalid" }),
		).toThrow(StorageResourceProtocolError);
	});

	it("validates metadata update, batch delete, and gc requests", () => {
		expect(
			parseUpdateStorageResourceRequest({
				filename: "renamed.txt",
				namespace: "archive",
				tags: ["v1", "prod"],
				note: "  重要备忘 ",
				pinned: true,
				expiresAt: null,
			}),
		).toEqual({
			filename: "renamed.txt",
			namespace: "archive",
			tags: ["v1", "prod"],
			note: "重要备忘",
			pinned: true,
			expiresAt: null,
		});

		expect(() => parseUpdateStorageResourceRequest({})).toThrow(
			StorageResourceProtocolError,
		);
		expect(() =>
			parseUpdateStorageResourceRequest({ filename: "a/b.txt" }),
		).toThrow(StorageResourceProtocolError);

		expect(
			parseBatchDeleteStorageResourcesRequest({
				ids: ["f1", "f2", "f1"],
				force: true,
			}),
		).toEqual({ ids: ["f1", "f2"], force: true });

		expect(
			parseBatchUpdateStorageResourcesRequest({
				ids: ["f1", "f2", "f1"],
				namespace: "Prod",
				pinned: true,
			}),
		).toEqual({ ids: ["f1", "f2"], namespace: "prod", pinned: true });
		expect(() =>
			parseBatchUpdateStorageResourcesRequest({ ids: ["f1"], filename: "x" }),
		).toThrow(StorageResourceProtocolError);

		expect(
			parseBatchRevokeStorageSharesRequest({ ids: ["s1", "s2", "s1"] }),
		).toEqual({ ids: ["s1", "s2"] });

		expect(
			parsePurgeInactiveStorageSharesRequest({
				statuses: ["revoked", "invalid", "revoked"],
			}),
		).toEqual({ statuses: ["revoked", "invalid"] });
		expect(() => parsePurgeInactiveStorageSharesRequest({})).toThrow(
			StorageResourceProtocolError,
		);

		expect(
			parseCleanupReleaseVersionsRequest({
				versions: ["0.40.0", "0.41.0", "0.40.0"],
			}),
		).toEqual({ versions: ["0.40.0", "0.41.0"] });
		expect(() =>
			parseCleanupReleaseVersionsRequest({ versions: ["bad-ver"] }),
		).toThrow(StorageResourceProtocolError);

		expect(parseStorageGcPreviewOptions({})).toEqual({
			stalePendingHours: 24,
			includeLocalScan: true,
		});
		expect(
			parseStorageGcRunRequest({
				cleanExpired: true,
				cleanDiskOrphans: true,
				orphanKeys: ["orphan/a.bin"],
			}),
		).toEqual({
			cleanExpired: true,
			cleanDiskOrphans: true,
			orphanKeys: ["orphan/a.bin"],
		});
	});
});
