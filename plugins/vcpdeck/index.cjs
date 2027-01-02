#!/usr/bin/env node
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// ../shared/dist/version.js
var require_version = __commonJS({
  "../shared/dist/version.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.VERSION = void 0;
    exports2.VERSION = "0.48.1";
  }
});

// ../shared/dist/network.js
var require_network = __commonJS({
  "../shared/dist/network.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.describeTransportError = describeTransportError;
    var TRANSPORT_CAUSE_DEPTH = 3;
    function describeTransportError(error) {
      if (!(error instanceof Error))
        return String(error);
      const parts = [error.message];
      let cause = error.cause;
      for (let depth = 0; depth < TRANSPORT_CAUSE_DEPTH && cause; depth += 1) {
        const row = cause;
        const detail = typeof row.code === "string" ? row.code : typeof row.message === "string" ? row.message : null;
        if (detail !== null)
          parts.push(detail);
        cause = row.cause;
      }
      return parts.join(" / ");
    }
  }
});

// ../shared/dist/client-lifecycle.js
var require_client_lifecycle = __commonJS({
  "../shared/dist/client-lifecycle.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.CLIENT_PRUNE_OFFLINE_DAYS_MAX = exports2.CLIENT_PRUNE_OFFLINE_DAYS_MIN = exports2.CLIENT_PURGE_BLOCKER_TABLES = exports2.ClientLifecycleProtocolError = exports2.CLIENT_LIFECYCLE_ERROR_CODES = exports2.CLIENT_LIST_STATUSES = void 0;
    exports2.parseClientListStatus = parseClientListStatus;
    exports2.parseClientPruneInput = parseClientPruneInput;
    exports2.parseClientRetireInput = parseClientRetireInput;
    exports2.CLIENT_LIST_STATUSES = ["online", "offline", "all", "retired"];
    exports2.CLIENT_LIFECYCLE_ERROR_CODES = [
      "CLIENT_NOT_FOUND",
      /** 机器在线：必须先停机/卸载再退役（CAS 前置条件）。 */
      "CLIENT_ONLINE",
      "CLIENT_ALREADY_RETIRED",
      /** restore / purge 要求机器处于已退役状态。 */
      "CLIENT_NOT_RETIRED",
      /** 存在活跃资源占用：需显式 cleanupResources=true 才允许退役。 */
      "CLIENT_HAS_ACTIVE_RESOURCES",
      /** 存在历史审计引用（11 表）：物理 Purge 被拒绝。 */
      "CLIENT_PURGE_BLOCKED",
      /** 批量 Prune 已在进行中（单进程互斥）。 */
      "CLIENT_PRUNE_BUSY"
    ];
    var ClientLifecycleProtocolError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "ClientLifecycleProtocolError";
      }
    };
    exports2.ClientLifecycleProtocolError = ClientLifecycleProtocolError;
    function parseClientListStatus(value) {
      if (value === void 0 || value === null || value === "")
        return void 0;
      if (typeof value === "string" && exports2.CLIENT_LIST_STATUSES.includes(value)) {
        return value;
      }
      throw new ClientLifecycleProtocolError(`status \u5FC5\u987B\u662F ${exports2.CLIENT_LIST_STATUSES.join("|")}`);
    }
    exports2.CLIENT_PURGE_BLOCKER_TABLES = [
      "job",
      "agentSession",
      "agentRun",
      "agentAuditEvent",
      "terminalSession",
      "terminalAuditEvent",
      "sessionHostInstance",
      "sessionHostAuditEvent",
      "agentPlacementTask",
      "feature",
      "file"
    ];
    exports2.CLIENT_PRUNE_OFFLINE_DAYS_MIN = 1;
    exports2.CLIENT_PRUNE_OFFLINE_DAYS_MAX = 3650;
    function parseClientPruneInput(value) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new ClientLifecycleProtocolError("input must be an object");
      }
      const record = value;
      const offlineDays = record.offlineDays;
      if (typeof offlineDays !== "number" || !Number.isInteger(offlineDays) || offlineDays < exports2.CLIENT_PRUNE_OFFLINE_DAYS_MIN || offlineDays > exports2.CLIENT_PRUNE_OFFLINE_DAYS_MAX) {
        throw new ClientLifecycleProtocolError(`offlineDays \u5FC5\u987B\u662F [${exports2.CLIENT_PRUNE_OFFLINE_DAYS_MIN}, ${exports2.CLIENT_PRUNE_OFFLINE_DAYS_MAX}] \u5185\u7684\u6574\u6570`);
      }
      let clientIds;
      if (record.clientIds !== void 0) {
        if (!Array.isArray(record.clientIds) || record.clientIds.some((id) => typeof id !== "string" || id.trim() === "")) {
          throw new ClientLifecycleProtocolError("clientIds \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32\u6570\u7EC4");
        }
        if (new Set(record.clientIds).size !== record.clientIds.length) {
          throw new ClientLifecycleProtocolError("clientIds \u4E0D\u5F97\u5305\u542B\u91CD\u590D\u503C");
        }
        clientIds = record.clientIds.map((id) => id.trim());
      }
      const retire = parseClientRetireInput({
        cleanupResources: record.cleanupResources,
        reason: record.reason
      });
      return {
        offlineDays,
        ...clientIds !== void 0 ? { clientIds } : {},
        ...retire.cleanupResources !== void 0 ? { cleanupResources: retire.cleanupResources } : {},
        ...retire.reason !== void 0 ? { reason: retire.reason } : {}
      };
    }
    function parseClientRetireInput(value) {
      if (value === void 0 || value === null)
        return {};
      if (typeof value !== "object" || Array.isArray(value)) {
        throw new ClientLifecycleProtocolError("input must be an object");
      }
      const record = value;
      if (record.cleanupResources !== void 0 && typeof record.cleanupResources !== "boolean") {
        throw new ClientLifecycleProtocolError("cleanupResources \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
      }
      if (record.reason !== void 0 && record.reason !== null && typeof record.reason !== "string") {
        throw new ClientLifecycleProtocolError("reason \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
      }
      const reasonRaw = typeof record.reason === "string" ? record.reason.trim() : void 0;
      if (reasonRaw !== void 0 && reasonRaw.length > 200) {
        throw new ClientLifecycleProtocolError("reason \u6700\u957F 200 \u5B57\u7B26");
      }
      return {
        ...typeof record.cleanupResources === "boolean" ? { cleanupResources: record.cleanupResources } : {},
        ...reasonRaw ? { reason: reasonRaw } : {}
      };
    }
  }
});

// ../shared/dist/client-annotations.js
var require_client_annotations = __commonJS({
  "../shared/dist/client-annotations.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.parseClientAnnotationsInput = parseClientAnnotationsInput;
    exports2.hasClientAnnotations = hasClientAnnotations;
    exports2.parseClientAnnotations = parseClientAnnotations;
    var MAX_PUBLIC_ADDRESSES = 4;
    var MAX_HOST_LENGTH = 253;
    var MAX_NOTES_LENGTH = 1e3;
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function isIPv4(value) {
      const parts = value.split(".");
      if (parts.length !== 4)
        return false;
      return parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
    }
    function isIPv6(value) {
      if (!value.includes(":") || value.includes("%") || value.length > 45 || !/^[0-9A-Fa-f:.]+$/.test(value)) {
        return false;
      }
      try {
        const parsed = new URL(`http://[${value}]/`);
        return parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
      } catch {
        return false;
      }
    }
    function isHostname(value) {
      if (value.length === 0 || value.length > MAX_HOST_LENGTH)
        return false;
      return value.split(".").every((label) => label.length >= 1 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label));
    }
    function parseAddressList(value, field, validator, label) {
      if (value === void 0)
        return [];
      if (!Array.isArray(value)) {
        throw new Error(`annotations.publicAddress.${field} \u5FC5\u987B\u4E3A\u6570\u7EC4`);
      }
      if (value.length > MAX_PUBLIC_ADDRESSES) {
        throw new Error(`annotations.publicAddress.${field} \u6700\u591A ${MAX_PUBLIC_ADDRESSES} \u4E2A`);
      }
      const result = [];
      for (const candidate of value) {
        if (typeof candidate !== "string") {
          throw new Error(`annotations.publicAddress.${field} \u7684\u5143\u7D20\u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
        }
        const normalized = candidate.trim();
        if (!validator(normalized)) {
          throw new Error(`annotations.publicAddress.${field} \u542B\u975E\u6CD5 ${label} \u5730\u5740\uFF1A${normalized}`);
        }
        if (result.includes(normalized)) {
          throw new Error(`annotations.publicAddress.${field} \u4E0D\u80FD\u5305\u542B\u91CD\u590D\u5730\u5740`);
        }
        result.push(normalized);
      }
      return result;
    }
    function parseHost(value) {
      if (value === void 0 || value === null)
        return null;
      if (typeof value !== "string") {
        throw new Error("annotations.publicAddress.host \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32\u6216 null");
      }
      const normalized = value.trim().toLowerCase().replace(/\.$/, "");
      if (normalized.length === 0)
        return null;
      if (!isHostname(normalized)) {
        throw new Error("annotations.publicAddress.host \u4E0D\u662F\u5408\u6CD5\u57DF\u540D");
      }
      return normalized;
    }
    function parseNotes(value) {
      if (value === void 0 || value === null)
        return null;
      if (typeof value !== "string") {
        throw new Error("annotations.notes \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32\u6216 null");
      }
      const normalized = value.trim();
      if (normalized.length === 0)
        return null;
      if (normalized.length > MAX_NOTES_LENGTH) {
        throw new Error(`annotations.notes \u4E0D\u80FD\u8D85\u8FC7 ${MAX_NOTES_LENGTH} \u5B57\u7B26`);
      }
      if (hasControlCharacters(normalized)) {
        throw new Error("annotations.notes \u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26");
      }
      return normalized;
    }
    function hasControlCharacters(value) {
      for (const char of value) {
        const code = char.codePointAt(0) ?? 0;
        if (code <= 8 || code === 11 || code === 12 || code >= 14 && code <= 31 || code === 127) {
          return true;
        }
      }
      return false;
    }
    function parsePublicAddress(value) {
      if (value === void 0 || value === null)
        return null;
      if (!isRecord3(value)) {
        throw new Error("annotations.publicAddress \u5FC5\u987B\u4E3A\u5BF9\u8C61\u6216 null");
      }
      for (const key of Object.keys(value)) {
        if (key !== "v4" && key !== "v6" && key !== "host") {
          throw new Error(`annotations.publicAddress \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      return {
        v4: parseAddressList(value.v4, "v4", isIPv4, "IPv4"),
        v6: parseAddressList(value.v6, "v6", isIPv6, "IPv6"),
        host: parseHost(value.host)
      };
    }
    function parseClientAnnotationsInput(value) {
      if (!isRecord3(value)) {
        throw new Error("annotations \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      for (const key of Object.keys(value)) {
        if (key !== "publicAddress" && key !== "notes") {
          throw new Error(`annotations \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      return {
        publicAddress: parsePublicAddress(value.publicAddress),
        notes: parseNotes(value.notes)
      };
    }
    function hasClientAnnotations(input) {
      return input.publicAddress !== null || input.notes !== null;
    }
    function parseClientAnnotations(value) {
      if (!isRecord3(value)) {
        throw new Error("annotations \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      if (Object.keys(value).length === 0)
        return null;
      for (const key of Object.keys(value)) {
        if (key !== "publicAddress" && key !== "notes" && key !== "updatedAt") {
          throw new Error(`annotations \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      const publicAddress = parsePublicAddress(value.publicAddress);
      const notes = parseNotes(value.notes);
      if (typeof value.updatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value.updatedAt) || Number.isNaN(Date.parse(value.updatedAt))) {
        throw new Error("annotations.updatedAt \u5FC5\u987B\u4E3A ISO \u65F6\u95F4\u5B57\u7B26\u4E32");
      }
      if (publicAddress === null && notes === null)
        return null;
      return {
        publicAddress,
        notes,
        updatedAt: new Date(value.updatedAt).toISOString()
      };
    }
  }
});

// ../shared/dist/client-installer.js
var require_client_installer = __commonJS({
  "../shared/dist/client-installer.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.ClientInstallerErrorCode = void 0;
    exports2.parseClientInstallerPlatform = parseClientInstallerPlatform;
    exports2.parseClientInstallerConfigUpdate = parseClientInstallerConfigUpdate;
    exports2.parseClientInstallerNameUpdate = parseClientInstallerNameUpdate;
    exports2.ClientInstallerErrorCode = {
      DISABLED: "CLIENT_INSTALLER_DISABLED",
      RELEASE_NOT_READY: "CLIENT_INSTALLER_RELEASE_NOT_READY",
      ARCHIVE_MISSING: "CLIENT_INSTALLER_ARCHIVE_MISSING",
      PLATFORM_UNSUPPORTED: "CLIENT_INSTALLER_PLATFORM_UNSUPPORTED",
      ASSET_MISSING: "CLIENT_INSTALLER_ASSET_MISSING",
      PSK_INVALID: "CLIENT_INSTALLER_PSK_INVALID",
      CLIENT_NOT_FOUND: "CLIENT_INSTALLER_CLIENT_NOT_FOUND"
    };
    function parseClientInstallerPlatform(value) {
      if (value === "win-x64" || value === "linux-x64" || value === "linux-x64-musl")
        return value;
      throw new Error("platform \u5FC5\u987B\u4E3A win-x64\u3001linux-x64 \u6216 linux-x64-musl");
    }
    function parseClientInstallerConfigUpdate(value) {
      if (!isRecord3(value) || Object.keys(value).length !== 1 || typeof value.enabled !== "boolean") {
        throw new Error("body \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B boolean enabled");
      }
      return { enabled: value.enabled };
    }
    function parseClientInstallerNameUpdate(value) {
      if (!isRecord3(value) || Object.keys(value).length !== 1 || typeof value.name !== "string") {
        throw new Error("body \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B string name");
      }
      const name = value.name.trim();
      if (!name || name.length > 100)
        throw new Error("name \u957F\u5EA6\u5FC5\u987B\u4E3A 1-100");
      return { name };
    }
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
  }
});

// ../shared/dist/release-target.js
var require_release_target = __commonJS({
  "../shared/dist/release-target.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.RELEASE_PLATFORMS = exports2.RUNTIME_PLATFORMS = exports2.REQUIRED_RELEASE_PLATFORMS = void 0;
    exports2.isRuntimePlatform = isRuntimePlatform;
    exports2.parseRuntimePlatform = parseRuntimePlatform;
    exports2.isReleasePlatform = isReleasePlatform;
    exports2.parseReleasePlatform = parseReleasePlatform;
    exports2.clientReleasePlatform = clientReleasePlatform;
    exports2.releaseFileApplies = releaseFileApplies;
    exports2.parseMuslReleaseTarget = parseMuslReleaseTarget;
    exports2.selectClientReleaseTarget = selectClientReleaseTarget;
    exports2.selectClientReleaseArchive = selectClientReleaseArchive;
    exports2.selectServerReleaseTarget = selectServerReleaseTarget;
    var update_js_1 = require_update();
    exports2.REQUIRED_RELEASE_PLATFORMS = [
      "win-x64",
      "linux-x64"
    ];
    exports2.RUNTIME_PLATFORMS = [
      "win-x64",
      "linux-x64",
      "linux-x64-musl"
    ];
    function isRuntimePlatform(value) {
      return typeof value === "string" && exports2.RUNTIME_PLATFORMS.includes(value);
    }
    function parseRuntimePlatform(value) {
      if (!isRuntimePlatform(value)) {
        throw new Error("platform \u5FC5\u987B\u4E3A win-x64\u3001linux-x64 \u6216 linux-x64-musl");
      }
      return value;
    }
    exports2.RELEASE_PLATFORMS = [
      "win-x64",
      "linux-x64",
      "linux-x64-musl",
      "universal"
    ];
    function isReleasePlatform(value) {
      return typeof value === "string" && exports2.RELEASE_PLATFORMS.includes(value);
    }
    function parseReleasePlatform(value) {
      if (!isReleasePlatform(value)) {
        throw new Error("platform \u5FC5\u987B\u4E3A win-x64\u3001linux-x64\u3001linux-x64-musl \u6216 universal");
      }
      return value;
    }
    function clientReleasePlatform(os, reported) {
      if (reported !== void 0 && !isRuntimePlatform(reported))
        return void 0;
      if (os.startsWith("win32")) {
        return reported === void 0 || reported === "win-x64" ? "win-x64" : void 0;
      }
      if (os.startsWith("linux")) {
        if (reported === void 0)
          return "linux-x64";
        return reported === "win-x64" ? void 0 : reported;
      }
      return void 0;
    }
    function releaseFileApplies(relPath, role, platform) {
      if (relPath === "manifest.json" || relPath === "delta.json" || relPath.endsWith(".sig")) {
        return false;
      }
      if (relPath.startsWith("launcher/"))
        return true;
      const rolePrefix = `${role}/`;
      if (!relPath.startsWith(rolePrefix))
        return false;
      const frpPrefix = `${rolePrefix}dist/frp/`;
      if (relPath.startsWith(frpPrefix)) {
        const target = relPath.slice(frpPrefix.length).split("/")[0];
        return target === platform || platform === "linux-x64-musl" && target === "linux-x64";
      }
      const nativePrefix = `${rolePrefix}native/`;
      if (relPath.startsWith(nativePrefix)) {
        const target = relPath.slice(nativePrefix.length).split("/")[0];
        return target === platform;
      }
      return true;
    }
    var MUSL_RUNTIME_HOSTS = ["nodejs.org", "unofficial-builds.nodejs.org"];
    function isPlainRecord(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function requireExactKeys(value, keys, label) {
      const actual = Object.keys(value).sort();
      const expected = [...keys].sort();
      if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
        throw new Error(`${label} \u5B57\u6BB5\u5FC5\u987B\u4E14\u53EA\u80FD\u662F ${keys.join("\u3001")}`);
      }
    }
    function parseMuslReleaseTarget(value) {
      if (!isPlainRecord(value))
        throw new Error("release-target \u5FC5\u987B\u662F\u5BF9\u8C61");
      requireExactKeys(value, ["schema", "platform", "role", "runtime"], "release-target");
      if (value.schema !== 1)
        throw new Error("release-target.schema \u5FC5\u987B\u4E3A 1");
      if (value.platform !== "linux-x64-musl") {
        throw new Error("release-target.platform \u5FC5\u987B\u4E3A linux-x64-musl");
      }
      if (value.role !== "client") {
        throw new Error("release-target.role \u5FC5\u987B\u4E3A client");
      }
      if (!isPlainRecord(value.runtime)) {
        throw new Error("release-target.runtime \u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      requireExactKeys(value.runtime, ["version", "url", "sha256"], "release-target.runtime");
      const { version, url, sha256 } = value.runtime;
      if (typeof version !== "string" || !/^24\.\d+\.\d+$/.test(version)) {
        throw new Error("release-target.runtime.version \u5FC5\u987B\u662F Node 24 \u7248\u672C\u53F7");
      }
      if (typeof url !== "string") {
        throw new Error("release-target.runtime.url \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch {
        throw new Error("release-target.runtime.url \u4E0D\u662F\u5408\u6CD5 URL");
      }
      const approvedHost = MUSL_RUNTIME_HOSTS.some((host) => host === parsedUrl.hostname);
      if (parsedUrl.protocol !== "https:" || !approvedHost) {
        throw new Error(`release-target.runtime.url \u5FC5\u987B\u6765\u81EA https://${MUSL_RUNTIME_HOSTS.join(" \u6216 https://")} \u7684\u9501\u5B9A\u7248\u672C`);
      }
      if (parsedUrl.pathname.split("/").pop() !== `node-v${version}-linux-x64-musl.tar.gz`) {
        throw new Error("release-target.runtime.url \u6587\u4EF6\u540D\u5FC5\u987B\u4E0E\u9501\u5B9A\u7248\u672C\u3001\u5E73\u53F0\u4E00\u81F4");
      }
      if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) {
        throw new Error("release-target.runtime.sha256 \u5FC5\u987B\u662F 64 \u4F4D\u5C0F\u5199\u5341\u516D\u8FDB\u5236 SHA-256");
      }
      return {
        schema: 1,
        platform: "linux-x64-musl",
        role: "client",
        runtime: { version, url, sha256 }
      };
    }
    function selectClientReleaseTarget(release, os, reported, launcherFeatures) {
      const platform = clientReleasePlatform(os, reported);
      if (!platform)
        return void 0;
      if (launcherFeatures?.includes("universal-layout")) {
        const universal = release.archives?.universal;
        if ((0, update_js_1.isReleaseArchiveAvailable)(universal)) {
          return { platform: "universal", archive: universal };
        }
      }
      const archive = release.archives?.[platform];
      return (0, update_js_1.isReleaseArchiveAvailable)(archive) ? { platform, archive } : void 0;
    }
    function selectClientReleaseArchive(release, os, reported, launcherFeatures) {
      return selectClientReleaseTarget(release, os, reported, launcherFeatures)?.archive;
    }
    function selectServerReleaseTarget(release, os, launcherFeatures) {
      if (launcherFeatures?.includes("universal-layout")) {
        const universal = release.archives?.universal;
        if ((0, update_js_1.isReleaseArchiveAvailable)(universal)) {
          return { platform: "universal", archive: universal };
        }
      }
      const platform = (0, update_js_1.platformFromOs)(os);
      if (!platform)
        return void 0;
      const archive = release.archives?.[platform];
      return (0, update_js_1.isReleaseArchiveAvailable)(archive) ? { platform, archive } : void 0;
    }
  }
});

// ../shared/dist/update.js
var require_update = __commonJS({
  "../shared/dist/update.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.RELEASE_NOTES_MAX_LENGTH = exports2.RELEASE_SCOPES = exports2.RELEASE_BASELINE_VARIANTS = exports2.RELEASE_BASELINE_LIMIT_MAX = exports2.MUSL_PTY_MAX_BYTES = exports2.RELEASE_SIGNING_FILES_MAX = exports2.ReleaseSigningErrorCode = exports2.ReleaseRetryErrorCode = exports2.ReleaseUploadErrorCode = exports2.ReleaseClientState = exports2.ReleaseStatus = exports2.LAUNCHER_FEATURES = exports2.ReleaseArtifactErrorCode = exports2.MIN_UPDATE_PLAN_LAUNCHER_VERSION = exports2.CONTROL_PROTOCOL_VERSION = void 0;
    exports2.parseReleaseScope = parseReleaseScope;
    exports2.resolveReleaseScope = resolveReleaseScope;
    exports2.parseReleaseNotes = parseReleaseNotes;
    exports2.parseReleaseUploadCreateInput = parseReleaseUploadCreateInput;
    exports2.parseReleaseUploadPartRefresh = parseReleaseUploadPartRefresh;
    exports2.parseReleaseUploadComplete = parseReleaseUploadComplete;
    exports2.isSafeReleaseFilePath = isSafeReleaseFilePath;
    exports2.canonicalReleaseManifestJson = canonicalReleaseManifestJson;
    exports2.parseReleaseFileEntry = parseReleaseFileEntry;
    exports2.parseReleaseDeltaManifest = parseReleaseDeltaManifest;
    exports2.parseReleaseBaselineVariant = parseReleaseBaselineVariant;
    exports2.parseMuslPtyBuildMeta = parseMuslPtyBuildMeta;
    exports2.parseReleaseSignableManifest = parseReleaseSignableManifest;
    exports2.parseReleaseSignManifestInput = parseReleaseSignManifestInput;
    exports2.parseReleaseBaselineWriteInput = parseReleaseBaselineWriteInput;
    exports2.parseReleaseArtifactDeps = parseReleaseArtifactDeps;
    exports2.parseLauncherFeatures = parseLauncherFeatures;
    exports2.parseLauncherVersion = parseLauncherVersion;
    exports2.isReleaseArchiveAvailable = isReleaseArchiveAvailable;
    exports2.hasAllReleaseArchives = hasAllReleaseArchives;
    exports2.isCatchUpTarget = isCatchUpTarget;
    exports2.selectLatestCatchUpTarget = selectLatestCatchUpTarget;
    exports2.platformFromOs = platformFromOs;
    var release_target_js_1 = require_release_target();
    exports2.CONTROL_PROTOCOL_VERSION = 2;
    exports2.MIN_UPDATE_PLAN_LAUNCHER_VERSION = "0.23.6";
    exports2.ReleaseArtifactErrorCode = {
      LAUNCHER_UPGRADE_REQUIRED: "LAUNCHER_UPGRADE_REQUIRED",
      MANIFEST_SIGNATURE_INVALID: "MANIFEST_SIGNATURE_INVALID",
      MANIFEST_PATH_UNSAFE: "MANIFEST_PATH_UNSAFE",
      FILE_HASH_MISMATCH: "FILE_HASH_MISMATCH",
      DELTA_BASELINE_UNAVAILABLE: "DELTA_BASELINE_UNAVAILABLE",
      ASSEMBLE_FAILED: "ASSEMBLE_FAILED",
      RELEASE_ARTIFACTS_INCOMPLETE: "RELEASE_ARTIFACTS_INCOMPLETE",
      DEPS_INSTALL_FAILED: "DEPS_INSTALL_FAILED",
      DOWNLOAD_FAILED: "DOWNLOAD_FAILED",
      SHA256_MISMATCH: "SHA256_MISMATCH",
      EXTRACT_FAILED: "EXTRACT_FAILED"
    };
    exports2.LAUNCHER_FEATURES = ["universal-layout", "deps-cache"];
    var ReleaseStatus;
    (function(ReleaseStatus2) {
      ReleaseStatus2["UPLOADED"] = "uploaded";
      ReleaseStatus2["UPDATING_SERVER"] = "updating_server";
      ReleaseStatus2["UPDATING_CLIENTS"] = "updating_clients";
      ReleaseStatus2["DONE"] = "done";
      ReleaseStatus2["FAILED"] = "failed";
    })(ReleaseStatus || (exports2.ReleaseStatus = ReleaseStatus = {}));
    var ReleaseClientState;
    (function(ReleaseClientState2) {
      ReleaseClientState2["PENDING"] = "pending";
      ReleaseClientState2["UPDATING"] = "updating";
      ReleaseClientState2["DONE"] = "done";
      ReleaseClientState2["FAILED"] = "failed";
    })(ReleaseClientState || (exports2.ReleaseClientState = ReleaseClientState = {}));
    exports2.ReleaseUploadErrorCode = {
      DIRECT_UPLOAD_REQUIRED: "RELEASE_DIRECT_UPLOAD_REQUIRED",
      SESSION_NOT_FOUND: "RELEASE_UPLOAD_SESSION_NOT_FOUND",
      SESSION_EXPIRED: "RELEASE_UPLOAD_SESSION_EXPIRED",
      SESSION_CONFLICT: "RELEASE_UPLOAD_SESSION_CONFLICT",
      SIZE_MISMATCH: "RELEASE_UPLOAD_SIZE_MISMATCH",
      PROVIDER_FAILED: "RELEASE_UPLOAD_PROVIDER_FAILED"
    };
    exports2.ReleaseRetryErrorCode = {
      NOT_FOUND: "RELEASE_NOT_FOUND",
      CLIENT_NOT_FOUND: "RELEASE_CLIENT_NOT_FOUND",
      RETRY_NOT_ALLOWED: "RELEASE_RETRY_NOT_ALLOWED"
    };
    exports2.ReleaseSigningErrorCode = {
      KEY_UNAVAILABLE: "RELEASE_SIGNING_KEY_UNAVAILABLE",
      MANIFEST_INVALID: "RELEASE_MANIFEST_INVALID",
      BUILD_ASSET_NOT_FOUND: "RELEASE_BUILD_ASSET_NOT_FOUND",
      BUILD_ASSET_INVALID: "RELEASE_BUILD_ASSET_INVALID",
      BASELINE_INVALID: "RELEASE_BASELINE_INVALID"
    };
    exports2.RELEASE_SIGNING_FILES_MAX = 5e4;
    exports2.MUSL_PTY_MAX_BYTES = 10 * 1024 * 1024;
    exports2.RELEASE_BASELINE_LIMIT_MAX = 10;
    exports2.RELEASE_BASELINE_VARIANTS = [
      "universal",
      "win-x64",
      "linux-x64"
    ];
    exports2.RELEASE_SCOPES = ["all", "server-only"];
    function parseReleaseScope(value) {
      if (value === void 0 || value === null)
        return void 0;
      if (typeof value !== "string") {
        throw new Error("scope \u5E94\u4E3A all \u6216 server-only");
      }
      const trimmed = value.trim();
      if (!trimmed)
        return void 0;
      if (trimmed !== "all" && trimmed !== "server-only") {
        throw new Error("scope \u5E94\u4E3A all \u6216 server-only");
      }
      return trimmed;
    }
    function resolveReleaseScope(release) {
      return release.scope === "server-only" ? "server-only" : "all";
    }
    exports2.RELEASE_NOTES_MAX_LENGTH = 2e3;
    function parseReleaseNotes(value) {
      if (value === void 0 || value === null)
        return void 0;
      if (typeof value !== "string") {
        throw new Error("notes \u5E94\u4E3A\u5B57\u7B26\u4E32");
      }
      const trimmed = value.trim();
      if (!trimmed)
        return void 0;
      if (trimmed.length > exports2.RELEASE_NOTES_MAX_LENGTH) {
        throw new Error(`notes \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.RELEASE_NOTES_MAX_LENGTH} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseReleaseUploadCreateInput(value) {
      const shapeError = "body \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B version/platform/sha256/size\uFF08\u53EF\u9644 artifactKind/fromVersion/expectedFromVersions/notes/scope\uFF09";
      const requiredKeys = [
        "version",
        "platform",
        "sha256",
        "size"
      ];
      const allowedKeys = [
        ...requiredKeys,
        "artifactKind",
        "fromVersion",
        "expectedFromVersions",
        "notes",
        "scope"
      ];
      if (!isRecord3(value) || Object.keys(value).some((key) => !allowedKeys.includes(key)) || requiredKeys.some((key) => !Object.keys(value).includes(key))) {
        throw new Error(shapeError);
      }
      if (typeof value.version !== "string" || !/^\d+\.\d+\.\d+$/.test(value.version)) {
        throw new Error("version \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      const platform = (0, release_target_js_1.parseReleasePlatform)(value.platform);
      if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) {
        throw new Error("sha256 \u5E94\u4E3A 64 \u4F4D\u5C0F\u5199\u5341\u516D\u8FDB\u5236");
      }
      if (typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 1 || value.size > 2147483647) {
        throw new Error("size \u5E94\u4E3A 1\u20132147483647 \u7684\u6574\u6570");
      }
      const result = {
        version: value.version,
        platform,
        sha256: value.sha256,
        size: value.size
      };
      if (value.artifactKind !== void 0) {
        const kind = value.artifactKind;
        if (typeof kind !== "string" || kind !== "full" && kind !== "delta") {
          throw new Error("artifactKind \u5E94\u4E3A full \u6216 delta");
        }
        result.artifactKind = kind;
      }
      if (value.fromVersion !== void 0) {
        const fromVersion = value.fromVersion;
        if (typeof fromVersion !== "string" || fromVersion !== "" && !/^\d+\.\d+\.\d+$/.test(fromVersion)) {
          throw new Error("fromVersion \u5E94\u4E3A\u7A7A\u4E32\u6216 x.y.z \u683C\u5F0F");
        }
        result.fromVersion = fromVersion;
      }
      if (value.expectedFromVersions !== void 0) {
        const list = value.expectedFromVersions;
        if (!Array.isArray(list) || list.length > 3 || list.some((item) => typeof item !== "string" || !/^\d+\.\d+\.\d+$/.test(item)) || new Set(list).size !== list.length) {
          throw new Error("expectedFromVersions \u5E94\u4E3A\u81F3\u591A 3 \u4E2A\u4E0D\u91CD\u590D\u7684 x.y.z \u7248\u672C");
        }
        result.expectedFromVersions = list;
      }
      if (platform === "linux-x64-musl" && (result.artifactKind === "delta" || result.fromVersion !== void 0 && result.fromVersion !== "" || result.expectedFromVersions !== void 0 && result.expectedFromVersions.length > 0)) {
        throw new Error("linux-x64-musl \u53EA\u63A5\u53D7\u5B8C\u6574\u6784\u4EF6\uFF0C\u4E0D\u63A5\u53D7\u589E\u91CF\u5305\u6216\u57FA\u7EBF\u5217\u8868");
      }
      if (value.notes !== void 0) {
        const notes = parseReleaseNotes(value.notes);
        if (notes !== void 0) {
          result.notes = notes;
        }
      }
      if (value.scope !== void 0) {
        const scope = parseReleaseScope(value.scope);
        if (scope !== void 0) {
          result.scope = scope;
        }
      }
      return result;
    }
    function parseReleaseUploadPartRefresh(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, ["partNumbers"]) || !Array.isArray(value.partNumbers)) {
        throw new Error("body \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B partNumbers \u6570\u7EC4");
      }
      const partNumbers = value.partNumbers;
      if (partNumbers.length < 1 || partNumbers.length > 100 || partNumbers.some((part) => !Number.isInteger(part) || part < 1 || part > 1e4) || new Set(partNumbers).size !== partNumbers.length) {
        throw new Error("partNumbers \u5FC5\u987B\u5305\u542B 1\u2013100 \u4E2A\u4E0D\u91CD\u590D\u7684 1\u201310000 \u6574\u6570");
      }
      return { partNumbers };
    }
    function parseReleaseUploadComplete(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, ["uploadedBytes"]) || typeof value.uploadedBytes !== "number" || !Number.isSafeInteger(value.uploadedBytes) || value.uploadedBytes < 1 || value.uploadedBytes > 2147483647) {
        throw new Error("body \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B\u6709\u6548\u6574\u6570 uploadedBytes");
      }
      return { uploadedBytes: value.uploadedBytes };
    }
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function hasOnlyKeys(value, keys) {
      const actual = Object.keys(value);
      return actual.length === keys.length && actual.every((key) => keys.includes(key));
    }
    var RELEASE_MANIFEST_KEY_ORDER = [
      "version",
      "protocolVersion",
      "kind",
      "fromVersion",
      "files",
      "nodeVersion",
      "launcherMinVersion",
      "launcher",
      "sha256",
      "artifacts",
      "layout"
    ];
    function isSafeReleaseFilePath(path2) {
      if (typeof path2 !== "string" || path2.length === 0)
        return false;
      if (path2.includes("\0") || path2.includes("\\"))
        return false;
      if (path2.startsWith("/") || /^[A-Za-z]:/.test(path2))
        return false;
      return path2.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
    }
    function canonicalReleaseManifestJson(manifest) {
      const ordered = {};
      for (const key of RELEASE_MANIFEST_KEY_ORDER) {
        if (Object.prototype.hasOwnProperty.call(manifest, key)) {
          ordered[key] = manifest[key];
        }
      }
      return JSON.stringify(ordered);
    }
    function parseReleaseFileEntry(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, ["path", "sha256", "size", "mode"])) {
        throw new Error("\u6587\u4EF6\u6761\u76EE\u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B path/sha256/size/mode");
      }
      if (typeof value.path !== "string" || !isSafeReleaseFilePath(value.path)) {
        throw new Error("path \u5E94\u4E3A\u76F8\u5BF9 apps/<version>/ \u7684\u5B89\u5168 POSIX \u8DEF\u5F84");
      }
      if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) {
        throw new Error("sha256 \u5E94\u4E3A 64 \u4F4D\u5C0F\u5199\u5341\u516D\u8FDB\u5236");
      }
      if (typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 0) {
        throw new Error("size \u5E94\u4E3A\u975E\u8D1F\u5B89\u5168\u6574\u6570");
      }
      if (typeof value.mode !== "number" || !Number.isInteger(value.mode) || value.mode < 0 || value.mode > 4095) {
        throw new Error("mode \u5E94\u4E3A\u5408\u6CD5 POSIX \u6743\u9650\u4F4D");
      }
      return {
        path: value.path,
        sha256: value.sha256,
        size: value.size,
        mode: value.mode
      };
    }
    function parseReleaseDeltaManifest(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, [
        "version",
        "protocolVersion",
        "kind",
        "fromVersion",
        "files"
      ])) {
        throw new Error("delta \u6E05\u5355\u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B version/protocolVersion/kind/fromVersion/files");
      }
      if (typeof value.version !== "string" || !/^\d+\.\d+\.\d+$/.test(value.version)) {
        throw new Error("version \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      if (value.protocolVersion !== exports2.CONTROL_PROTOCOL_VERSION) {
        throw new Error("protocolVersion \u5E94\u4E3A 2");
      }
      if (value.kind !== "delta") {
        throw new Error("kind \u5E94\u4E3A delta");
      }
      if (typeof value.fromVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(value.fromVersion)) {
        throw new Error("fromVersion \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      if (!Array.isArray(value.files)) {
        throw new Error("files \u5E94\u4E3A\u6570\u7EC4");
      }
      return {
        version: value.version,
        protocolVersion: exports2.CONTROL_PROTOCOL_VERSION,
        kind: "delta",
        fromVersion: value.fromVersion,
        files: value.files.map(parseReleaseFileEntry)
      };
    }
    var RELEASE_VERSION_STR_RE = /^\d+\.\d+\.\d+$/;
    var HEX_SHA256_STR_RE = /^[a-f0-9]{64}$/;
    var ALLOWED_SIGNABLE_KEYS = new Set(RELEASE_MANIFEST_KEY_ORDER);
    function parseReleaseBaselineVariant(value) {
      if (typeof value !== "string" || !exports2.RELEASE_BASELINE_VARIANTS.includes(value)) {
        throw new Error("variant \u5FC5\u987B\u4E3A universal\u3001win-x64 \u6216 linux-x64");
      }
      return value;
    }
    function parseMuslPtyBuildMeta(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, [
        "schema",
        "platform",
        "role",
        "runtime",
        "node",
        "compiler",
        "source",
        "ptySha256"
      ])) {
        throw new Error("build-meta \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B schema/platform/role/runtime/node/compiler/source/ptySha256");
      }
      if (value.schema !== 1)
        throw new Error("build-meta.schema \u5FC5\u987B\u4E3A 1");
      if (value.platform !== "linux-x64-musl") {
        throw new Error("build-meta.platform \u5FC5\u987B\u4E3A linux-x64-musl");
      }
      if (value.role !== "client") {
        throw new Error("build-meta.role \u5FC5\u987B\u4E3A client");
      }
      if (!isRecord3(value.runtime) || !hasOnlyKeys(value.runtime, ["version", "sha256"]) || typeof value.runtime.version !== "string" || !RELEASE_VERSION_STR_RE.test(value.runtime.version) || typeof value.runtime.sha256 !== "string" || !HEX_SHA256_STR_RE.test(value.runtime.sha256)) {
        throw new Error("build-meta.runtime \u5FC5\u987B\u5305\u542B\u5408\u6CD5 version \u4E0E 64 \u4F4D sha256");
      }
      if (!isRecord3(value.node) || !hasOnlyKeys(value.node, ["version", "abi"]) || typeof value.node.version !== "string" || value.node.version.trim().length === 0 || typeof value.node.abi !== "string" || value.node.abi.trim().length === 0) {
        throw new Error("build-meta.node \u5FC5\u987B\u5305\u542B\u975E\u7A7A version \u4E0E abi");
      }
      if (typeof value.compiler !== "string" || value.compiler.trim().length === 0 || typeof value.source !== "string" || value.source.trim().length === 0) {
        throw new Error("build-meta.compiler \u4E0E source \u5FC5\u987B\u4E3A\u975E\u7A7A\u5B57\u7B26\u4E32");
      }
      if (typeof value.ptySha256 !== "string" || !HEX_SHA256_STR_RE.test(value.ptySha256)) {
        throw new Error("build-meta.ptySha256 \u5E94\u4E3A 64 \u4F4D\u5C0F\u5199\u5341\u516D\u8FDB\u5236");
      }
      return {
        schema: 1,
        platform: "linux-x64-musl",
        role: "client",
        runtime: {
          version: value.runtime.version,
          sha256: value.runtime.sha256
        },
        node: {
          version: value.node.version.trim(),
          abi: value.node.abi.trim()
        },
        compiler: value.compiler.trim(),
        source: value.source.trim(),
        ptySha256: value.ptySha256
      };
    }
    function validateArtifactDesc(value, label) {
      if (!isRecord3(value))
        throw new Error(`${label} \u5FC5\u987B\u4E3A\u5BF9\u8C61`);
      for (const key of Object.keys(value)) {
        if (!["dir", "entry", "preStart", "deps"].includes(key)) {
          throw new Error(`${label} \u542B\u672A\u77E5\u5B57\u6BB5: ${key}`);
        }
      }
      if (typeof value.dir !== "string" || !isSafeReleaseFilePath(value.dir)) {
        throw new Error(`${label}.dir \u5E94\u4E3A\u5B89\u5168\u76F8\u5BF9 POSIX \u8DEF\u5F84`);
      }
      if (typeof value.entry !== "string" || !isSafeReleaseFilePath(value.entry)) {
        throw new Error(`${label}.entry \u5E94\u4E3A\u5B89\u5168\u76F8\u5BF9 POSIX \u8DEF\u5F84`);
      }
      if (value.preStart !== void 0 && (typeof value.preStart !== "string" || value.preStart.trim().length === 0)) {
        throw new Error(`${label}.preStart \u5E94\u4E3A\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (value.deps !== void 0) {
        parseReleaseArtifactDeps(value.deps);
      }
    }
    function parseReleaseSignableManifest(value) {
      if (!isRecord3(value)) {
        throw new Error("manifest \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      for (const key of Object.keys(value)) {
        if (!ALLOWED_SIGNABLE_KEYS.has(key)) {
          throw new Error(`manifest \u542B\u672A\u77E5\u5B57\u6BB5: ${key}`);
        }
      }
      if (typeof value.version !== "string" || !RELEASE_VERSION_STR_RE.test(value.version)) {
        throw new Error("manifest.version \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      if (value.protocolVersion !== exports2.CONTROL_PROTOCOL_VERSION) {
        throw new Error("manifest.protocolVersion \u5FC5\u987B\u4E3A 2");
      }
      if (value.kind !== void 0 && value.kind !== "full" && value.kind !== "delta") {
        throw new Error("manifest.kind \u4EC5\u652F\u6301 full \u6216 delta");
      }
      if (value.kind === "delta") {
        if (typeof value.fromVersion !== "string" || !RELEASE_VERSION_STR_RE.test(value.fromVersion)) {
          throw new Error("delta \u6E05\u5355\u7684 fromVersion \u683C\u5F0F\u5E94\u4E3A x.y.z");
        }
      } else if (value.fromVersion !== void 0 && (typeof value.fromVersion !== "string" || !RELEASE_VERSION_STR_RE.test(value.fromVersion))) {
        throw new Error("manifest.fromVersion \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      if (!Array.isArray(value.files) || value.files.length === 0 || value.files.length > exports2.RELEASE_SIGNING_FILES_MAX) {
        throw new Error(`manifest.files \u5FC5\u987B\u4E3A\u957F\u5EA6 1-${exports2.RELEASE_SIGNING_FILES_MAX} \u7684\u6570\u7EC4`);
      }
      const files = value.files.map(parseReleaseFileEntry);
      if (value.nodeVersion !== void 0 && typeof value.nodeVersion !== "string") {
        throw new Error("manifest.nodeVersion \u5E94\u4E3A\u5B57\u7B26\u4E32");
      }
      if (value.launcherMinVersion !== void 0 && (typeof value.launcherMinVersion !== "string" || !RELEASE_VERSION_STR_RE.test(value.launcherMinVersion))) {
        throw new Error("manifest.launcherMinVersion \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      if (value.sha256 !== void 0 && typeof value.sha256 !== "string") {
        throw new Error("manifest.sha256 \u5E94\u4E3A\u5B57\u7B26\u4E32");
      }
      if (value.layout !== void 0 && value.layout !== "universal") {
        throw new Error("manifest.layout \u4EC5\u652F\u6301 universal");
      }
      if (value.launcher !== void 0) {
        if (!isRecord3(value.launcher) || !hasOnlyKeys(value.launcher, ["dir", "entry"])) {
          throw new Error("manifest.launcher \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B dir/entry");
        }
        if (typeof value.launcher.dir !== "string" || !isSafeReleaseFilePath(value.launcher.dir) || typeof value.launcher.entry !== "string" || !isSafeReleaseFilePath(value.launcher.entry)) {
          throw new Error("manifest.launcher.dir/entry \u5E94\u4E3A\u5B89\u5168\u76F8\u5BF9 POSIX \u8DEF\u5F84");
        }
      }
      if (value.artifacts !== void 0) {
        if (!isRecord3(value.artifacts)) {
          throw new Error("manifest.artifacts \u5FC5\u987B\u4E3A\u5BF9\u8C61");
        }
        for (const [k, v] of Object.entries(value.artifacts)) {
          if (k !== "server" && k !== "client") {
            throw new Error(`manifest.artifacts \u542B\u672A\u77E5\u6784\u4EF6: ${k}`);
          }
          validateArtifactDesc(v, `manifest.artifacts.${k}`);
        }
      }
      return { ...value, files };
    }
    function parseReleaseSignManifestInput(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, ["manifest"])) {
        throw new Error("\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B manifest");
      }
      return { manifest: parseReleaseSignableManifest(value.manifest) };
    }
    function parseReleaseBaselineWriteInput(value) {
      if (!isRecord3(value) || !hasOnlyKeys(value, ["manifest"])) {
        throw new Error("\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B manifest");
      }
      return { manifest: parseReleaseSignableManifest(value.manifest) };
    }
    function parseReleaseArtifactDeps(value) {
      if (!isRecord3(value) || typeof value.mode !== "string") {
        throw new Error("deps \u5FC5\u987B\u4E3A\u542B mode \u7684\u5BF9\u8C61");
      }
      if (value.mode === "bundled") {
        if (!hasOnlyKeys(value, ["mode"])) {
          throw new Error("bundled \u6A21\u5F0F\u4E0D\u5F97\u542B\u989D\u5916\u5B57\u6BB5");
        }
        return { mode: "bundled" };
      }
      if (value.mode === "vendored") {
        if (!hasOnlyKeys(value, ["mode", "dir"])) {
          throw new Error("vendored \u6A21\u5F0F\u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B mode/dir");
        }
        if (typeof value.dir !== "string" || value.dir.length === 0 || value.dir.length > 256 || !isSafeReleaseFilePath(value.dir)) {
          throw new Error("deps.dir \u5E94\u4E3A\u5B89\u5168\u76F8\u5BF9 POSIX \u8DEF\u5F84");
        }
        return { mode: "vendored", dir: value.dir };
      }
      if (value.mode === "npm") {
        if (!hasOnlyKeys(value, [
          "mode",
          "packageJson",
          "lockfile",
          "hash",
          "verifyEntries"
        ])) {
          throw new Error("npm \u6A21\u5F0F\u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B mode/packageJson/lockfile/hash/verifyEntries");
        }
        if (typeof value.packageJson !== "string" || !isSafeReleaseFilePath(value.packageJson)) {
          throw new Error("deps.packageJson \u5E94\u4E3A\u5B89\u5168\u76F8\u5BF9\u8DEF\u5F84");
        }
        if (typeof value.lockfile !== "string" || !isSafeReleaseFilePath(value.lockfile)) {
          throw new Error("deps.lockfile \u5E94\u4E3A\u5B89\u5168\u76F8\u5BF9\u8DEF\u5F84");
        }
        if (typeof value.hash !== "string" || !/^[a-f0-9]{64}$/.test(value.hash)) {
          throw new Error("deps.hash \u5E94\u4E3A 64 \u4F4D\u5C0F\u5199\u5341\u516D\u8FDB\u5236");
        }
        if (!Array.isArray(value.verifyEntries) || value.verifyEntries.length === 0 || value.verifyEntries.length > 32 || value.verifyEntries.some((entry) => typeof entry !== "string" || !isSafeReleaseFilePath(entry))) {
          throw new Error("deps.verifyEntries \u5E94\u4E3A 1-32 \u6761\u5B89\u5168\u76F8\u5BF9\u8DEF\u5F84");
        }
        return {
          mode: "npm",
          packageJson: value.packageJson,
          lockfile: value.lockfile,
          hash: value.hash,
          verifyEntries: [...value.verifyEntries]
        };
      }
      throw new Error("deps.mode \u5FC5\u987B\u4E3A bundled\u3001vendored \u6216 npm");
    }
    function parseLauncherFeatures(value) {
      if (!Array.isArray(value) || value.length > 16) {
        throw new Error("launcherFeatures \u5FC5\u987B\u4E3A\u957F\u5EA6 0-16 \u7684\u6570\u7EC4");
      }
      const out = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of value) {
        if (typeof item !== "string" || !exports2.LAUNCHER_FEATURES.includes(item)) {
          throw new Error(`launcherFeatures \u542B\u672A\u77E5\u7279\u6027: ${String(item)}`);
        }
        const feature = item;
        if (!seen.has(feature)) {
          seen.add(feature);
          out.push(feature);
        }
      }
      return out;
    }
    var LAUNCHER_VERSION_RE = /^\d+\.\d+\.\d+$/;
    function parseLauncherVersion(value) {
      if (typeof value !== "string") {
        throw new Error("launcherVersion \u5E94\u4E3A x.y.z \u5B57\u7B26\u4E32");
      }
      const trimmed = value.trim();
      if (!LAUNCHER_VERSION_RE.test(trimmed)) {
        throw new Error("launcherVersion \u683C\u5F0F\u5E94\u4E3A x.y.z");
      }
      return trimmed;
    }
    function isReleaseArchiveAvailable(archive) {
      return Boolean(archive && (archive.availability === void 0 || archive.availability === "available"));
    }
    function isArchiveComplete(archive) {
      if (!isReleaseArchiveAvailable(archive))
        return false;
      const deltas = archive.deltas ?? [];
      const present = new Set(deltas.map((delta) => delta.fromVersion));
      const expected = archive.expectedFromVersions ?? [];
      return expected.every((fromVersion) => present.has(fromVersion));
    }
    function hasAllReleaseArchives(release) {
      const archives = release.archives ?? {};
      if (isArchiveComplete(archives.universal))
        return true;
      return release_target_js_1.REQUIRED_RELEASE_PLATFORMS.every((platform) => isArchiveComplete(archives[platform]));
    }
    function isCatchUpTarget(release) {
      if (release.scope === "server-only") {
        return false;
      }
      if (release.status !== ReleaseStatus.UPDATING_CLIENTS && release.status !== ReleaseStatus.DONE) {
        return false;
      }
      return hasAllReleaseArchives(release);
    }
    function selectLatestCatchUpTarget(releases) {
      let latest = null;
      let latestAt = Number.NEGATIVE_INFINITY;
      for (const release of releases) {
        if (!isCatchUpTarget(release))
          continue;
        const at = Date.parse(release.createdAt);
        if (!Number.isFinite(at) || at <= latestAt)
          continue;
        latest = release;
        latestAt = at;
      }
      return latest;
    }
    function platformFromOs(os) {
      if (!os)
        return null;
      const lower = os.toLowerCase();
      if (lower.startsWith("win32") || lower === "win")
        return "win-x64";
      if (lower.startsWith("linux"))
        return "linux-x64";
      return null;
    }
  }
});

// ../shared/dist/studio-config.js
var require_studio_config = __commonJS({
  "../shared/dist/studio-config.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.DEFAULT_STUDIO_JEV_MODEL = exports2.DEFAULT_STUDIO_JEV_BASE_URL = exports2.DEFAULT_STUDIO_HORON_REMOTE_URL = exports2.STUDIO_HORON_BOOT_POLICIES = exports2.StudioConfigProtocolError = exports2.STUDIO_CONFIG_ERROR_CODES = void 0;
    exports2.parseStudioPluginConfigUpsertInput = parseStudioPluginConfigUpsertInput;
    exports2.parseStudioPluginConfigPullInput = parseStudioPluginConfigPullInput;
    exports2.STUDIO_CONFIG_ERROR_CODES = {
      PROTOCOL_INVALID: "STUDIO_CONFIG_PROTOCOL_INVALID",
      FORBIDDEN: "STUDIO_CONFIG_FORBIDDEN",
      KEY_UNAVAILABLE: "STUDIO_CONFIG_KEY_UNAVAILABLE",
      INTERNAL_ERROR: "STUDIO_CONFIG_INTERNAL_ERROR"
    };
    var StudioConfigProtocolError = class extends Error {
      code = exports2.STUDIO_CONFIG_ERROR_CODES.PROTOCOL_INVALID;
      constructor(message) {
        super(message);
        this.name = "StudioConfigProtocolError";
      }
    };
    exports2.StudioConfigProtocolError = StudioConfigProtocolError;
    exports2.STUDIO_HORON_BOOT_POLICIES = [
      "skip-persona-tagged",
      "circuit-only",
      "full"
    ];
    exports2.DEFAULT_STUDIO_HORON_REMOTE_URL = "https://aisoulkeeper.com";
    exports2.DEFAULT_STUDIO_JEV_BASE_URL = "https://openrouter.ai/api/alpha";
    exports2.DEFAULT_STUDIO_JEV_MODEL = "perplexity/pplx-decider-v1.2";
    var PROFILE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
    function isRecord3(v) {
      return typeof v === "object" && v !== null && !Array.isArray(v);
    }
    function validateHttpUrl(raw, field) {
      if (typeof raw !== "string") {
        throw new StudioConfigProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim().replace(/\/+$/, "");
      if (!trimmed || trimmed.length > 512) {
        throw new StudioConfigProtocolError(`${field} \u4E0D\u80FD\u4E3A\u7A7A\u4E14\u4E0D\u5F97\u8D85\u8FC7 512 \u5B57\u7B26`);
      }
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new StudioConfigProtocolError(`${field} \u4E0D\u662F\u6709\u6548\u7684 URL`);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:" || !parsed.hostname) {
        throw new StudioConfigProtocolError(`${field} \u4EC5\u652F\u6301 http/https URL`);
      }
      if (parsed.username || parsed.password) {
        throw new StudioConfigProtocolError(`${field} \u4E0D\u5F97\u5185\u5D4C\u7528\u6237\u540D\u6216\u5BC6\u7801`);
      }
      return trimmed;
    }
    var UPSERT_ALLOWED_KEYS = /* @__PURE__ */ new Set([
      "defaultActiveAgent",
      "defaultUserName",
      "accentByAgent",
      "horonEnabled",
      "horonRemoteUrl",
      "horonRemoteKey",
      "clearHoronRemoteKey",
      "horonBootPolicy",
      "jevBaseUrl",
      "jevApiKey",
      "clearJevApiKey",
      "jevModel",
      "mcpGatewayEnabled",
      "mcpGatewayProfile",
      "pfLocalEnabled"
    ]);
    function parseStudioPluginConfigUpsertInput(value) {
      if (!isRecord3(value)) {
        throw new StudioConfigProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      for (const key of Object.keys(value)) {
        if (!UPSERT_ALLOWED_KEYS.has(key)) {
          throw new StudioConfigProtocolError(`\u5305\u542B\u672A\u77E5\u5B57\u6BB5: ${key}`);
        }
      }
      const out = {};
      if (value.defaultActiveAgent !== void 0) {
        if (typeof value.defaultActiveAgent !== "string") {
          throw new StudioConfigProtocolError("defaultActiveAgent \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = value.defaultActiveAgent.trim();
        if (trimmed.length > 120) {
          throw new StudioConfigProtocolError("defaultActiveAgent \u4E0D\u5F97\u8D85\u8FC7 120 \u5B57\u7B26");
        }
        out.defaultActiveAgent = trimmed;
      }
      if (value.defaultUserName !== void 0) {
        if (typeof value.defaultUserName !== "string") {
          throw new StudioConfigProtocolError("defaultUserName \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = value.defaultUserName.trim();
        if (!trimmed || trimmed.length > 80) {
          throw new StudioConfigProtocolError("defaultUserName \u4E0D\u80FD\u4E3A\u7A7A\u4E14\u4E0D\u5F97\u8D85\u8FC7 80 \u5B57\u7B26");
        }
        out.defaultUserName = trimmed;
      }
      if (value.accentByAgent !== void 0) {
        if (!isRecord3(value.accentByAgent)) {
          throw new StudioConfigProtocolError("accentByAgent \u5FC5\u987B\u4E3A\u5BF9\u8C61\u6620\u5C04");
        }
        const entries = Object.entries(value.accentByAgent);
        if (entries.length > 100) {
          throw new StudioConfigProtocolError("accentByAgent \u6761\u76EE\u8FC7\u591A");
        }
        const normalized = {};
        for (const [k, v] of entries) {
          const name = k.trim();
          if (!name || name.length > 120) {
            throw new StudioConfigProtocolError("accentByAgent key \u975E\u6CD5");
          }
          if (typeof v !== "string" || !v.trim() || v.trim().length > 32) {
            throw new StudioConfigProtocolError(`accentByAgent[${name}] \u5FC5\u987B\u4E3A\u5408\u6CD5\u989C\u8272\u5B57\u7B26\u4E32`);
          }
          normalized[name] = v.trim();
        }
        out.accentByAgent = normalized;
      }
      for (const boolKey of [
        "horonEnabled",
        "clearHoronRemoteKey",
        "clearJevApiKey",
        "mcpGatewayEnabled",
        "pfLocalEnabled"
      ]) {
        if (value[boolKey] !== void 0) {
          if (typeof value[boolKey] !== "boolean") {
            throw new StudioConfigProtocolError(`${boolKey} \u5FC5\u987B\u4E3A boolean`);
          }
          out[boolKey] = value[boolKey];
        }
      }
      if (value.horonRemoteUrl !== void 0) {
        out.horonRemoteUrl = validateHttpUrl(value.horonRemoteUrl, "horonRemoteUrl");
      }
      if (value.horonRemoteKey !== void 0) {
        if (typeof value.horonRemoteKey !== "string") {
          throw new StudioConfigProtocolError("horonRemoteKey \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = value.horonRemoteKey.trim();
        if (trimmed.length > 512) {
          throw new StudioConfigProtocolError("horonRemoteKey \u957F\u5EA6\u4E0D\u5F97\u8D85\u8FC7 512");
        }
        if (trimmed)
          out.horonRemoteKey = trimmed;
      }
      if (value.horonBootPolicy !== void 0) {
        if (value.horonBootPolicy !== "skip-persona-tagged" && value.horonBootPolicy !== "circuit-only" && value.horonBootPolicy !== "full") {
          throw new StudioConfigProtocolError(`horonBootPolicy \u975E\u6CD5: ${String(value.horonBootPolicy)}`);
        }
        out.horonBootPolicy = value.horonBootPolicy;
      }
      if (value.jevBaseUrl !== void 0) {
        out.jevBaseUrl = validateHttpUrl(value.jevBaseUrl, "jevBaseUrl");
      }
      if (value.jevApiKey !== void 0) {
        if (typeof value.jevApiKey !== "string") {
          throw new StudioConfigProtocolError("jevApiKey \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = value.jevApiKey.trim();
        if (trimmed.length > 512) {
          throw new StudioConfigProtocolError("jevApiKey \u957F\u5EA6\u4E0D\u5F97\u8D85\u8FC7 512");
        }
        if (trimmed)
          out.jevApiKey = trimmed;
      }
      if (value.jevModel !== void 0) {
        if (typeof value.jevModel !== "string") {
          throw new StudioConfigProtocolError("jevModel \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = value.jevModel.trim();
        if (!trimmed || trimmed.length > 160) {
          throw new StudioConfigProtocolError("jevModel \u4E0D\u80FD\u4E3A\u7A7A\u4E14\u4E0D\u5F97\u8D85\u8FC7 160 \u5B57\u7B26");
        }
        out.jevModel = trimmed;
      }
      if (value.mcpGatewayProfile !== void 0) {
        if (typeof value.mcpGatewayProfile !== "string") {
          throw new StudioConfigProtocolError("mcpGatewayProfile \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = value.mcpGatewayProfile.trim();
        if (!PROFILE_SLUG_RE.test(trimmed)) {
          throw new StudioConfigProtocolError("mcpGatewayProfile \u4EC5\u652F\u6301\u5B57\u6BCD/\u6570\u5B57\u8D77\u59CB\u7684 1\u201364 \u4F4D\u5B57\u6BCD\u6570\u5B57\u53CA _-");
        }
        out.mcpGatewayProfile = trimmed;
      }
      return out;
    }
    function parseStudioPluginConfigPullInput(value) {
      if (value === void 0 || value === null)
        return {};
      if (!isRecord3(value)) {
        throw new StudioConfigProtocolError("pull \u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["knownVersion", "includePfLocalToken"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new StudioConfigProtocolError(`pull \u8BF7\u6C42\u4F53\u542B\u672A\u77E5\u5B57\u6BB5: ${key}`);
        }
      }
      const out = {};
      if (value.knownVersion !== void 0) {
        if (typeof value.knownVersion !== "number" || !Number.isInteger(value.knownVersion) || value.knownVersion < 0) {
          throw new StudioConfigProtocolError("knownVersion \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570");
        }
        out.knownVersion = value.knownVersion;
      }
      if (value.includePfLocalToken !== void 0) {
        if (typeof value.includePfLocalToken !== "boolean") {
          throw new StudioConfigProtocolError("includePfLocalToken \u5FC5\u987B\u4E3A boolean");
        }
        out.includePfLocalToken = value.includePfLocalToken;
      }
      return out;
    }
  }
});

// ../shared/dist/git-ssh.js
var require_git_ssh = __commonJS({
  "../shared/dist/git-ssh.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.GIT_SSH_TARGET_STATES = exports2.GitSshProtocolError = exports2.GIT_SSH_FAILURE_CODES = exports2.GIT_SSH_MAX_TARGETS = exports2.GIT_SSH_PROTOCOL_VERSION = void 0;
    exports2.isGitSshTargetState = isGitSshTargetState;
    exports2.isGitSshFailureCode = isGitSshFailureCode;
    exports2.parseGitSshCommand = parseGitSshCommand;
    exports2.parseGitSshAck = parseGitSshAck;
    exports2.parseGitSshCapability = parseGitSshCapability;
    exports2.parseGitSshTargetInput = parseGitSshTargetInput;
    exports2.GIT_SSH_PROTOCOL_VERSION = 1;
    exports2.GIT_SSH_MAX_TARGETS = 200;
    var MAX_PRIVATE_KEY_LENGTH = 8192;
    var MAX_PUBLIC_KEY_LENGTH = 512;
    var MAX_OPERATION_ID_LENGTH = 64;
    var MAX_CLIENT_ID_LENGTH = 128;
    exports2.GIT_SSH_FAILURE_CODES = [
      "GIT_SSH_KEY_UNAVAILABLE",
      "GIT_SSH_INSTALL_FAILED",
      "GIT_SSH_CLEAR_FAILED",
      "GIT_SSH_UNSUPPORTED"
    ];
    var GitSshProtocolError = class extends Error {
      code = "GIT_SSH_PROTOCOL_INVALID";
      constructor(message) {
        super(message);
        this.name = "GitSshProtocolError";
      }
    };
    exports2.GitSshProtocolError = GitSshProtocolError;
    function fail(message) {
      throw new GitSshProtocolError(message);
    }
    function assertRecord(value, what) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        fail(`${what} \u5FC5\u987B\u662F\u5BF9\u8C61`);
      }
    }
    function assertExactKeys(value, allowed, what) {
      const allowedSet = new Set(allowed);
      for (const key of Object.keys(value)) {
        if (!allowedSet.has(key))
          fail(`${what} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
      }
      for (const key of allowed) {
        if (!(key in value))
          fail(`${what} \u7F3A\u5C11\u5B57\u6BB5 ${key}`);
      }
    }
    function requireBoundedString(value, what, maxLength) {
      if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
        fail(`${what} \u5FC5\u987B\u4E3A\u957F\u5EA6 1-${maxLength} \u7684\u5B57\u7B26\u4E32`);
      }
      return value;
    }
    function requirePositiveInt(value, what) {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
        fail(`${what} \u5FC5\u987B\u4E3A\u6B63\u6574\u6570`);
      }
      return value;
    }
    function requireProtocolVersion(value) {
      if (value !== exports2.GIT_SSH_PROTOCOL_VERSION) {
        fail(`protocolVersion \u4E0D\u652F\u6301\uFF1A${String(value)}`);
      }
      return exports2.GIT_SSH_PROTOCOL_VERSION;
    }
    var OPENSSH_PRIVATE_KEY_PATTERN = /^-----BEGIN OPENSSH PRIVATE KEY-----[\s\S]+-----END OPENSSH PRIVATE KEY-----\s*$/;
    var OPENSSH_PUBLIC_KEY_PATTERN = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/;
    exports2.GIT_SSH_TARGET_STATES = [
      "pending",
      "installed",
      "clear-pending",
      "cleared",
      "failed",
      "ambiguous",
      "unsupported"
    ];
    function isGitSshTargetState(value) {
      return typeof value === "string" && exports2.GIT_SSH_TARGET_STATES.includes(value);
    }
    function isGitSshFailureCode(value) {
      return typeof value === "string" && exports2.GIT_SSH_FAILURE_CODES.includes(value);
    }
    function parseGitSshCommand(value) {
      assertRecord(value, "gitSshCommand");
      if (value.action === "clear") {
        assertExactKeys(value, ["protocolVersion", "operationId", "version", "action"], "gitSshCommand");
        return {
          protocolVersion: requireProtocolVersion(value.protocolVersion),
          operationId: requireBoundedString(value.operationId, "operationId", MAX_OPERATION_ID_LENGTH),
          version: requirePositiveInt(value.version, "version"),
          action: "clear"
        };
      }
      if (value.action !== "install") {
        fail(`unknown gitSshCommand action: ${String(value.action)}`);
      }
      assertExactKeys(value, ["protocolVersion", "operationId", "version", "action", "privateKey", "publicKey"], "gitSshCommand");
      const { privateKey, publicKey } = value;
      if (typeof privateKey !== "string" || privateKey.length > MAX_PRIVATE_KEY_LENGTH || !OPENSSH_PRIVATE_KEY_PATTERN.test(privateKey)) {
        fail("privateKey \u5FC5\u987B\u662F OpenSSH \u79C1\u94A5\u88C5\u7532\u6587\u672C");
      }
      if (typeof publicKey !== "string" || publicKey.length > MAX_PUBLIC_KEY_LENGTH || !OPENSSH_PUBLIC_KEY_PATTERN.test(publicKey)) {
        fail("publicKey \u5FC5\u987B\u662F\u5355\u884C ssh-ed25519 \u516C\u94A5");
      }
      return {
        protocolVersion: requireProtocolVersion(value.protocolVersion),
        operationId: requireBoundedString(value.operationId, "operationId", MAX_OPERATION_ID_LENGTH),
        version: requirePositiveInt(value.version, "version"),
        action: "install",
        privateKey,
        publicKey
      };
    }
    function parseGitSshAck(value) {
      assertRecord(value, "gitSshAck");
      const state = value.state;
      if (state === "failed") {
        assertExactKeys(value, ["protocolVersion", "operationId", "version", "state", "code"], "gitSshAck");
        if (!exports2.GIT_SSH_FAILURE_CODES.includes(value.code)) {
          fail("gitSshAck.code \u5FC5\u987B\u4E3A\u5DF2\u77E5\u5931\u8D25\u7801");
        }
        return {
          protocolVersion: requireProtocolVersion(value.protocolVersion),
          operationId: requireBoundedString(value.operationId, "operationId", MAX_OPERATION_ID_LENGTH),
          version: requirePositiveInt(value.version, "version"),
          state: "failed",
          code: value.code
        };
      }
      if (state !== "installed" && state !== "cleared") {
        fail(`gitSshAck.state \u5FC5\u987B\u4E3A installed\u3001cleared \u6216 failed\uFF1A${String(state)}`);
      }
      assertExactKeys(value, ["protocolVersion", "operationId", "version", "state"], "gitSshAck");
      return {
        protocolVersion: requireProtocolVersion(value.protocolVersion),
        operationId: requireBoundedString(value.operationId, "operationId", MAX_OPERATION_ID_LENGTH),
        version: requirePositiveInt(value.version, "version"),
        state
      };
    }
    function parseGitSshCapability(value) {
      assertRecord(value, "gitSsh");
      if (value.available === true) {
        assertExactKeys(value, ["available", "protocolVersion"], "gitSsh");
        if (value.protocolVersion !== exports2.GIT_SSH_PROTOCOL_VERSION) {
          fail(`gitSsh.protocolVersion \u4E0D\u652F\u6301\uFF1A${String(value.protocolVersion)}`);
        }
        return { available: true, protocolVersion: exports2.GIT_SSH_PROTOCOL_VERSION };
      }
      if (value.available === false) {
        assertExactKeys(value, ["available", "code"], "gitSsh");
        if (value.code !== "GIT_SSH_UNAVAILABLE") {
          fail("gitSsh.code \u5FC5\u987B\u4E3A GIT_SSH_UNAVAILABLE");
        }
        return { available: false, code: "GIT_SSH_UNAVAILABLE" };
      }
      fail("gitSsh.available \u5FC5\u987B\u4E3A boolean");
    }
    function parseGitSshTargetInput(value) {
      assertRecord(value, "gitSshTargetInput");
      assertExactKeys(value, ["clientIds"], "gitSshTargetInput");
      const raw = value.clientIds;
      if (!Array.isArray(raw)) {
        fail("clientIds \u5FC5\u987B\u662F\u6570\u7EC4");
      }
      if (raw.length > exports2.GIT_SSH_MAX_TARGETS) {
        fail(`clientIds \u6570\u91CF\u4E0D\u5F97\u8D85\u8FC7 ${exports2.GIT_SSH_MAX_TARGETS}`);
      }
      const clientIds = raw.map((item, index) => requireBoundedString(item, `clientIds[${index}]`, MAX_CLIENT_ID_LENGTH));
      if (new Set(clientIds).size !== clientIds.length) {
        fail("clientIds \u5B58\u5728\u91CD\u590D\u9879");
      }
      return { clientIds };
    }
  }
});

// ../shared/dist/tailnet.js
var require_tailnet = __commonJS({
  "../shared/dist/tailnet.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.TAILNET_ERROR_CODES = exports2.TAILNET_CAPABILITY = exports2.TAILNET_PROTOCOL_VERSION = void 0;
    exports2.isTailnetErrorCode = isTailnetErrorCode;
    exports2.parseTailnetKeyInput = parseTailnetKeyInput2;
    exports2.parseTailnetKeyInfo = parseTailnetKeyInfo2;
    exports2.parseTailnetJobPayload = parseTailnetJobPayload;
    exports2.parseTailnetSnapshot = parseTailnetSnapshot;
    exports2.parseTailnetJobResult = parseTailnetJobResult;
    exports2.parseTailnetCapability = parseTailnetCapability;
    exports2.parseTailnetSecretRequest = parseTailnetSecretRequest;
    exports2.parseTailnetSecretResponse = parseTailnetSecretResponse;
    exports2.assertTailnetSecretUsable = assertTailnetSecretUsable;
    exports2.parseTailnetStatus = parseTailnetStatus2;
    exports2.TAILNET_PROTOCOL_VERSION = 1;
    exports2.TAILNET_CAPABILITY = "tailnet.manage";
    exports2.TAILNET_ERROR_CODES = {
      CLI_MISSING: "TAILNET_CLI_MISSING",
      CLI_FAILED: "TAILNET_CLI_FAILED",
      PROBE_TIMEOUT: "TAILNET_PROBE_TIMEOUT",
      UNSUPPORTED_PLATFORM: "TAILNET_UNSUPPORTED_PLATFORM",
      INSTALL_FAILED: "TAILNET_INSTALL_FAILED",
      INSTALL_REBOOT_REQUIRED: "TAILNET_INSTALL_REBOOT_REQUIRED",
      EXISTING_CONFIG: "TAILNET_EXISTING_CONFIG",
      JOIN_FAILED: "TAILNET_JOIN_FAILED",
      SECRET_TIMEOUT: "TAILNET_SECRET_TIMEOUT",
      SECRET_DENIED: "TAILNET_SECRET_DENIED",
      SECRET_EXPIRED: "TAILNET_SECRET_EXPIRED",
      SECRET_MISMATCH: "TAILNET_SECRET_MISMATCH",
      SECRET_CLEANUP_FAILED: "TAILNET_SECRET_CLEANUP_FAILED",
      KEY_UNAVAILABLE: "TAILNET_KEY_UNAVAILABLE",
      KEY_BUSY: "TAILNET_KEY_BUSY",
      OPERATION_BUSY: "TAILNET_OPERATION_BUSY",
      OPERATION_MISMATCH: "TAILNET_OPERATION_MISMATCH"
    };
    var TAILNET_ERROR_CODE_VALUES = Object.values(exports2.TAILNET_ERROR_CODES);
    function isTailnetErrorCode(value) {
      return typeof value === "string" && TAILNET_ERROR_CODE_VALUES.includes(value);
    }
    var MAX_NAME = 100;
    var MAX_ID = 128;
    var MAX_AUTH_KEY = 4096;
    var MAX_VERSION = 100;
    var MAX_NODE_NAME = 253;
    var MAX_ADDRESSES = 16;
    var ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
    var TAILNET_REUSE_VALUES = [
      "single",
      "reusable",
      "unknown"
    ];
    var TAILNET_KEY_USE_VALUES = [
      "available",
      "reserved",
      "spent",
      "uncertain"
    ];
    var TAILNET_INSTALLED_VALUES = ["yes", "no", "unknown"];
    var TAILNET_SERVICE_VALUES = ["running", "stopped", "unknown"];
    var TAILNET_BACKEND_VALUES = [
      "running",
      "needs-login",
      "needs-approval",
      "stopped",
      "unknown"
    ];
    var TAILNET_STAGE_VALUES = [
      "inspected",
      "installed",
      "joined",
      "existing-login",
      "awaiting-approval",
      "interrupted"
    ];
    var TAILNET_ACTION_KEYS = {
      inspect: ["action"],
      ensure: ["action", "credentialId", "installIfMissing", "allowUncertainReuse"]
    };
    var TAILNET_ACTION_OPTIONAL_KEYS = {
      inspect: [],
      ensure: ["allowUncertainReuse"]
    };
    function requireRecord(value, label) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`${label} \u5FC5\u987B\u4E3A\u5BF9\u8C61`);
      }
      return value;
    }
    function requireExactKeys(value, label, allowed, optional = []) {
      const record = requireRecord(value, label);
      for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
          throw new Error(`${label} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      for (const key of allowed) {
        if (optional.includes(key))
          continue;
        if (!Object.hasOwn(record, key)) {
          throw new Error(`${label} \u7F3A\u5C11\u5B57\u6BB5 ${key}`);
        }
      }
      return record;
    }
    function requireBoundedString(value, field, maxLength) {
      if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
        throw new Error(`${field} \u5FC5\u987B\u4E3A\u957F\u5EA6 1-${maxLength} \u7684\u5B57\u7B26\u4E32`);
      }
      return value;
    }
    function requireBoolean(value, field) {
      if (typeof value !== "boolean") {
        throw new Error(`${field} \u5FC5\u987B\u4E3A\u5E03\u5C14\u503C`);
      }
      return value;
    }
    function requireEnum(value, field, allowed) {
      if (typeof value !== "string" || !allowed.includes(value)) {
        throw new Error(`${field} \u53D6\u503C\u4E0D\u5408\u6CD5`);
      }
      return value;
    }
    function requireIsoInstant(value, field) {
      if (typeof value !== "string" || !ISO_INSTANT.test(value) || !Number.isFinite(Date.parse(value))) {
        throw new Error(`${field} \u5FC5\u987B\u4E3A\u53EF\u89E3\u6790\u7684 ISO \u65F6\u95F4`);
      }
      return value;
    }
    function requireAuthKey(value, field) {
      const key = requireBoundedString(value, field, MAX_AUTH_KEY);
      if (/[\r\n\0]/.test(key)) {
        throw new Error(`${field} \u4E0D\u5F97\u5305\u542B CR/LF/NUL`);
      }
      return key;
    }
    function parseTailnetKeyInput2(value) {
      const record = requireExactKeys(value, "tailnet key input", [
        "name",
        "authKey",
        "declaredReuse",
        "declaredExpiresAt"
      ]);
      return {
        name: requireBoundedString(record.name, "name", MAX_NAME),
        authKey: requireAuthKey(record.authKey, "authKey"),
        declaredReuse: requireEnum(record.declaredReuse, "declaredReuse", TAILNET_REUSE_VALUES),
        declaredExpiresAt: record.declaredExpiresAt === null ? null : requireIsoInstant(record.declaredExpiresAt, "declaredExpiresAt")
      };
    }
    function parseTailnetKeyInfo2(value) {
      const record = requireExactKeys(value, "tailnet key info", [
        "id",
        "name",
        "declaredReuse",
        "declaredExpiresAt",
        "use",
        "createdAt"
      ]);
      return {
        id: requireBoundedString(record.id, "id", MAX_ID),
        name: requireBoundedString(record.name, "name", MAX_NAME),
        declaredReuse: requireEnum(record.declaredReuse, "declaredReuse", TAILNET_REUSE_VALUES),
        declaredExpiresAt: record.declaredExpiresAt === null ? null : requireIsoInstant(record.declaredExpiresAt, "declaredExpiresAt"),
        use: requireEnum(record.use, "use", TAILNET_KEY_USE_VALUES),
        createdAt: requireIsoInstant(record.createdAt, "createdAt")
      };
    }
    function parseTailnetJobPayload(value) {
      const record = requireRecord(value, "tailnet job payload");
      const action = record.action;
      if (action !== "inspect" && action !== "ensure") {
        throw new Error("tailnet job payload \u7684 action \u4E0D\u5408\u6CD5");
      }
      requireExactKeys(record, "tailnet job payload", TAILNET_ACTION_KEYS[action], TAILNET_ACTION_OPTIONAL_KEYS[action]);
      if (action === "inspect") {
        return { action: "inspect" };
      }
      const payload = {
        action: "ensure",
        credentialId: requireBoundedString(record.credentialId, "credentialId", MAX_ID),
        installIfMissing: requireBoolean(record.installIfMissing, "installIfMissing")
      };
      if (record.allowUncertainReuse !== void 0) {
        payload.allowUncertainReuse = requireBoolean(record.allowUncertainReuse, "allowUncertainReuse");
      }
      return payload;
    }
    function parseTailnetSnapshot(value) {
      const record = requireExactKeys(value, "tailnet snapshot", [
        "installed",
        "version",
        "service",
        "backend",
        "nodeName",
        "ipv4",
        "ipv6",
        "observedAt",
        "errorCode"
      ]);
      return {
        installed: requireEnum(record.installed, "installed", TAILNET_INSTALLED_VALUES),
        version: record.version === null ? null : requireBoundedString(record.version, "version", MAX_VERSION),
        service: requireEnum(record.service, "service", TAILNET_SERVICE_VALUES),
        backend: requireEnum(record.backend, "backend", TAILNET_BACKEND_VALUES),
        nodeName: record.nodeName === null ? null : requireBoundedString(record.nodeName, "nodeName", MAX_NODE_NAME),
        ipv4: requireAddresses(record.ipv4, "ipv4", 4),
        ipv6: requireAddresses(record.ipv6, "ipv6", 6),
        observedAt: requireIsoInstant(record.observedAt, "observedAt"),
        errorCode: record.errorCode === null ? null : requireEnum(record.errorCode, "errorCode", TAILNET_ERROR_CODE_VALUES)
      };
    }
    function parseTailnetJobResult(value) {
      const record = requireExactKeys(value, "tailnet job result", [
        "stage",
        "snapshot"
      ]);
      return {
        stage: requireEnum(record.stage, "stage", TAILNET_STAGE_VALUES),
        snapshot: parseTailnetSnapshot(record.snapshot)
      };
    }
    function parseTailnetCapability(value) {
      const record = requireExactKeys(value, "tailnet capability", [
        "protocolVersion"
      ]);
      if (record.protocolVersion !== exports2.TAILNET_PROTOCOL_VERSION) {
        throw new Error("tailnet capability \u7684 protocolVersion \u4E0D\u5408\u6CD5");
      }
      return { protocolVersion: exports2.TAILNET_PROTOCOL_VERSION };
    }
    function parseTailnetSecretRequest(value) {
      const record = requireExactKeys(value, "tailnet secret request", [
        "protocolVersion",
        "jobId",
        "requestId"
      ]);
      if (record.protocolVersion !== exports2.TAILNET_PROTOCOL_VERSION) {
        throw new Error("tailnet secret request \u7684 protocolVersion \u4E0D\u5408\u6CD5");
      }
      return {
        protocolVersion: exports2.TAILNET_PROTOCOL_VERSION,
        jobId: requireBoundedString(record.jobId, "jobId", MAX_ID),
        requestId: requireBoundedString(record.requestId, "requestId", MAX_ID)
      };
    }
    function parseTailnetSecretResponse(value) {
      const record = requireExactKeys(value, "tailnet secret response", [
        "protocolVersion",
        "jobId",
        "requestId",
        "expiresAt",
        "authKey"
      ]);
      if (record.protocolVersion !== exports2.TAILNET_PROTOCOL_VERSION) {
        throw new Error("tailnet secret response \u7684 protocolVersion \u4E0D\u5408\u6CD5");
      }
      return {
        protocolVersion: exports2.TAILNET_PROTOCOL_VERSION,
        jobId: requireBoundedString(record.jobId, "jobId", MAX_ID),
        requestId: requireBoundedString(record.requestId, "requestId", MAX_ID),
        expiresAt: requireIsoInstant(record.expiresAt, "expiresAt"),
        authKey: requireAuthKey(record.authKey, "authKey")
      };
    }
    function assertTailnetSecretUsable(response, expected, nowMs = Date.now()) {
      if (response.jobId !== expected.jobId || response.requestId !== expected.requestId) {
        throw codedError(exports2.TAILNET_ERROR_CODES.SECRET_MISMATCH, "tailnet secret response \u4E0E\u5F53\u524D\u8BF7\u6C42\u4E0D\u5339\u914D");
      }
      if (Date.parse(response.expiresAt) <= nowMs) {
        throw codedError(exports2.TAILNET_ERROR_CODES.SECRET_EXPIRED, "tailnet secret response \u5DF2\u8FC7\u671F");
      }
      return response;
    }
    function parseTailnetStatus2(value) {
      const record = requireExactKeys(value, "tailnet status", [
        "clientId",
        "online",
        "supported",
        "snapshot"
      ]);
      return {
        clientId: requireBoundedString(record.clientId, "clientId", MAX_ID),
        online: requireBoolean(record.online, "online"),
        supported: requireBoolean(record.supported, "supported"),
        snapshot: record.snapshot === null ? null : parseTailnetSnapshot(record.snapshot)
      };
    }
    function requireAddresses(value, field, family) {
      if (!Array.isArray(value) || value.length > MAX_ADDRESSES) {
        throw new Error(`${field} \u5FC5\u987B\u4E3A\u4E0D\u8D85\u8FC7 ${MAX_ADDRESSES} \u9879\u7684\u6570\u7EC4`);
      }
      return value.map((item) => {
        if (typeof item !== "string" || !isIpLiteral(item, family)) {
          throw new Error(`${field} \u542B\u975E\u6CD5 IP \u5730\u5740`);
        }
        return item;
      });
    }
    function codedError(code, message) {
      const error = new Error(message);
      error.code = code;
      return error;
    }
    function isIpLiteral(value, family) {
      return family === 4 ? isIPv4Literal(value) : isIPv6Literal(value);
    }
    function isIPv4Literal(value) {
      const parts = value.split(".");
      if (parts.length !== 4)
        return false;
      for (const part of parts) {
        if (part.length === 0 || part.length > 3)
          return false;
        if (!/^[0-9]+$/.test(part))
          return false;
        if (part.length > 1 && part.startsWith("0"))
          return false;
        if (Number(part) > 255)
          return false;
      }
      return true;
    }
    function isIPv6Literal(input) {
      if (input.length < 2 || input.length > 45)
        return false;
      if (input.includes("%"))
        return false;
      const compressionIndex = input.indexOf("::");
      if (compressionIndex === -1) {
        const groups = input.split(":");
        return countIPv6Groups(groups) === 8;
      }
      const right = input.slice(compressionIndex + 2);
      if (right.includes("::"))
        return false;
      const leftPart = input.slice(0, compressionIndex);
      const left = leftPart === "" ? [] : leftPart.split(":");
      const tail = right === "" ? [] : right.split(":");
      const effective = countIPv6Groups([...left, ...tail]);
      return effective >= 0 && effective <= 7;
    }
    function countIPv6Groups(groups) {
      let effective = 0;
      for (let index = 0; index < groups.length; index += 1) {
        const group = groups[index];
        if (group.length === 0)
          return -1;
        if (group.includes(".")) {
          if (index !== groups.length - 1)
            return -1;
          if (!isIPv4Literal(group))
            return -1;
          effective += 2;
          continue;
        }
        if (!/^[0-9a-fA-F]{1,4}$/.test(group))
          return -1;
        effective += 1;
      }
      return effective;
    }
  }
});

// ../shared/dist/terminal.js
var require_terminal = __commonJS({
  "../shared/dist/terminal.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.TERMINAL_SHELL_KINDS = exports2.TerminalProtocolError = exports2.TerminalLimits = exports2.TERMINAL_AUDIT_EVENTS = exports2.TERMINAL_SESSION_STATUSES = exports2.TERMINAL_ERROR_CODES = void 0;
    exports2.terminalErrorCode = terminalErrorCode;
    exports2.safeTerminalErrorMessage = safeTerminalErrorMessage;
    exports2.isTerminalSessionStatus = isTerminalSessionStatus;
    exports2.isTerminalAuditEventName = isTerminalAuditEventName;
    exports2.utf8ByteLength = utf8ByteLength;
    exports2.isValidTerminalSize = isValidTerminalSize;
    exports2.parseTerminalCapabilityStatus = parseTerminalCapabilityStatus;
    exports2.parseTerminalShellInfo = parseTerminalShellInfo;
    exports2.parseTerminalSessionInfo = parseTerminalSessionInfo;
    exports2.parseTerminalAuditInfo = parseTerminalAuditInfo;
    exports2.parseTerminalSessionCreateRequest = parseTerminalSessionCreateRequest;
    exports2.parseTerminalClientRequest = parseTerminalClientRequest;
    exports2.parseTerminalClientResponse = parseTerminalClientResponse;
    exports2.parseTerminalOutputChunk = parseTerminalOutputChunk;
    exports2.parseTerminalExitReport = parseTerminalExitReport;
    exports2.parseTerminalStateReport = parseTerminalStateReport;
    exports2.parseTerminalStateAck = parseTerminalStateAck;
    exports2.parseTerminalBrowserAttach = parseTerminalBrowserAttach;
    exports2.parseTerminalBrowserInput = parseTerminalBrowserInput;
    exports2.parseTerminalBrowserResize = parseTerminalBrowserResize;
    exports2.parseTerminalBrowserTakeover = parseTerminalBrowserTakeover;
    exports2.parseTerminalBrowserDetach = parseTerminalBrowserDetach;
    exports2.parseTerminalBrowserAckOutput = parseTerminalBrowserAckOutput;
    exports2.parseTerminalBrowserResync = parseTerminalBrowserResync;
    exports2.parseTerminalBrowserAttached = parseTerminalBrowserAttached;
    exports2.parseTerminalSnapshotMessage = parseTerminalSnapshotMessage;
    exports2.parseTerminalControlState = parseTerminalControlState;
    exports2.parseTerminalSessionStateMessage = parseTerminalSessionStateMessage;
    exports2.parseTerminalError = parseTerminalError;
    exports2.TERMINAL_ERROR_CODES = [
      "TERMINAL_CLIENT_OFFLINE",
      "TERMINAL_UNSUPPORTED",
      "TERMINAL_NATIVE_BACKEND_UNAVAILABLE",
      "TERMINAL_SESSION_NOT_FOUND",
      "TERMINAL_SESSION_LIMIT_REACHED",
      "TERMINAL_SHELL_NOT_AVAILABLE",
      "TERMINAL_SESSION_ENDED",
      "TERMINAL_READ_ONLY",
      "TERMINAL_CONTROL_PROTECTED",
      "TERMINAL_CONTROL_CONFLICT",
      "TERMINAL_PTY_SPAWN_FAILED",
      "TERMINAL_PTY_IO_FAILED",
      "TERMINAL_SNAPSHOT_FAILED",
      "TERMINAL_RESYNC_REQUIRED",
      "TERMINAL_CLIENT_RESTARTED",
      "TERMINAL_REQUEST_TIMEOUT",
      "TERMINAL_INPUT_TOO_LARGE",
      "TERMINAL_RATE_LIMITED",
      "TERMINAL_PROTOCOL_INVALID"
    ];
    function terminalErrorCode(code, message) {
      return { code, message };
    }
    function safeTerminalErrorMessage(value) {
      return typeof value === "string" && value.length > 0 ? value.slice(0, 200) : "Terminal operation failed";
    }
    exports2.TERMINAL_SESSION_STATUSES = [
      "starting",
      "active",
      "detached",
      "exited",
      "interrupted",
      "expired",
      "closed",
      "error"
    ];
    exports2.TERMINAL_AUDIT_EVENTS = [
      "created",
      "create_failed",
      "attached",
      "detached",
      "takeover",
      "closed",
      "expired",
      "exited",
      "interrupted"
    ];
    function isTerminalSessionStatus(v) {
      return typeof v === "string" && exports2.TERMINAL_SESSION_STATUSES.includes(v);
    }
    function isTerminalAuditEventName(v) {
      return typeof v === "string" && exports2.TERMINAL_AUDIT_EVENTS.includes(v);
    }
    exports2.TerminalLimits = {
      maxSessionsPerClient: 5,
      reconnectGraceMs: 3e4,
      detachedTtlMs: 30 * 6e4,
      maxInputBytes: 64 * 1024,
      maxOutputChunkBytes: 64 * 1024,
      maxSnapshotBytes: 8 * 1024 * 1024,
      syncBacklogBytes: 2 * 1024 * 1024,
      scrollbackLines: 2e3,
      /** 慢消费者：live 状态下 ack 落后超过该块数即标记 resync */
      slowConsumerGapBlocks: 512,
      minCols: 20,
      maxCols: 500,
      minRows: 5,
      maxRows: 300,
      maxStateSessions: 5
    };
    function utf8ByteLength(value) {
      return new TextEncoder().encode(value).byteLength;
    }
    function isValidTerminalSize(cols, rows) {
      return Number.isInteger(cols) && Number.isInteger(rows) && cols >= exports2.TerminalLimits.minCols && cols <= exports2.TerminalLimits.maxCols && rows >= exports2.TerminalLimits.minRows && rows <= exports2.TerminalLimits.maxRows;
    }
    var TerminalProtocolError = class extends Error {
      code = "TERMINAL_PROTOCOL_INVALID";
      constructor(message) {
        super(message);
        this.name = "TerminalProtocolError";
      }
    };
    exports2.TerminalProtocolError = TerminalProtocolError;
    function isRecord3(v) {
      return typeof v === "object" && v !== null && !Array.isArray(v);
    }
    function assertRecord(v, what) {
      if (!isRecord3(v))
        throw new TerminalProtocolError(`${what} \u5FC5\u987B\u662F\u5BF9\u8C61`);
    }
    function assertKeys(v, allowed, what) {
      for (const key of Object.keys(v)) {
        if (!allowed.has(key))
          throw new TerminalProtocolError(`${what} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
      }
    }
    function assertString(v, what, maxBytes) {
      if (typeof v !== "string" || v.length === 0)
        throw new TerminalProtocolError(`${what} \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      if (maxBytes !== void 0 && utf8ByteLength(v) > maxBytes)
        throw new TerminalProtocolError(`${what} \u8D85\u8FC7 ${maxBytes} \u5B57\u8282\u4E0A\u9650`);
    }
    function assertOptionalString(v, what, maxBytes) {
      if (v !== void 0)
        assertString(v, what, maxBytes);
    }
    function assertSessionId(v) {
      assertString(v, "sessionId", 128);
    }
    function assertRequestId(v) {
      assertString(v, "requestId", 128);
    }
    function assertErrorCode(v, what) {
      assertString(v, what);
      if (!exports2.TERMINAL_ERROR_CODES.includes(v))
        throw new TerminalProtocolError(`${what} \u4E0D\u5728 allowlist`);
    }
    function assertTerminalSize(v, what) {
      const cols = v.cols;
      const rows = v.rows;
      if (typeof cols !== "number" || typeof rows !== "number" || !isValidTerminalSize(cols, rows)) {
        throw new TerminalProtocolError(`${what} \u5C3A\u5BF8\u975E\u6CD5`);
      }
    }
    function assertDate(v, what) {
      assertString(v, what, 64);
      if (Number.isNaN(Date.parse(v)))
        throw new TerminalProtocolError(`${what} \u4E0D\u662F\u5408\u6CD5\u65E5\u671F`);
    }
    function assertOptionalDate(v, what) {
      if (v !== void 0)
        assertDate(v, what);
    }
    function parseTerminalCapabilityStatus(v) {
      assertRecord(v, "capabilityDetails.terminal");
      assertKeys(v, /* @__PURE__ */ new Set(["available", "backend", "code", "message"]), "capabilityDetails.terminal");
      if (typeof v.available !== "boolean")
        throw new TerminalProtocolError("capabilityDetails.terminal.available \u5FC5\u987B\u662F\u5E03\u5C14");
      if (v.backend !== void 0 && v.backend !== "conpty" && v.backend !== "pty") {
        throw new TerminalProtocolError("capabilityDetails.terminal.backend \u4E0D\u53D7\u652F\u6301");
      }
      if (v.code !== void 0)
        assertErrorCode(v.code, "capabilityDetails.terminal.code");
      if (v.message !== void 0)
        assertString(v.message, "capabilityDetails.terminal.message", 200);
      return v;
    }
    exports2.TERMINAL_SHELL_KINDS = [
      "pwsh",
      "powershell",
      "cmd",
      "bash",
      "zsh",
      "sh",
      "other"
    ];
    function parseTerminalShellInfo(v) {
      assertRecord(v, "shell");
      assertKeys(v, /* @__PURE__ */ new Set(["id", "label", "kind", "isDefault"]), "shell");
      assertString(v.id, "shell.id", 64);
      assertString(v.label, "shell.label", 64);
      if (typeof v.kind !== "string" || !exports2.TERMINAL_SHELL_KINDS.includes(v.kind)) {
        throw new TerminalProtocolError("shell.kind \u4E0D\u53D7\u652F\u6301");
      }
      if (typeof v.isDefault !== "boolean")
        throw new TerminalProtocolError("shell.isDefault \u5FC5\u987B\u662F\u5E03\u5C14");
      return v;
    }
    function parseTerminalSessionInfo(v) {
      assertRecord(v, "session");
      assertKeys(v, /* @__PURE__ */ new Set([
        "sessionId",
        "clientId",
        "shellId",
        "shellLabel",
        "status",
        "cols",
        "rows",
        "createdByIdentityId",
        "createdByName",
        "createdAt",
        "lastAttachedAt",
        "detachedAt",
        "expiresAt",
        "endedAt",
        "endReason",
        "errorCode"
      ]), "session");
      const r = v;
      assertSessionId(r.sessionId);
      assertString(r.clientId, "clientId", 128);
      assertString(r.shellId, "shellId", 64);
      assertString(r.shellLabel, "shellLabel", 64);
      if (!isTerminalSessionStatus(r.status))
        throw new TerminalProtocolError("session.status \u4E0D\u53D7\u652F\u6301");
      assertTerminalSize(r, "session");
      for (const key of ["createdByIdentityId", "createdByName"]) {
        if (r[key] !== null)
          assertOptionalString(r[key], key, 128);
      }
      assertDate(r.createdAt, "createdAt");
      for (const key of [
        "lastAttachedAt",
        "detachedAt",
        "expiresAt",
        "endedAt"
      ]) {
        if (r[key] !== null)
          assertOptionalDate(r[key], key);
      }
      for (const key of ["endReason", "errorCode"]) {
        if (r[key] !== null)
          assertOptionalString(r[key], key, 200);
      }
      return v;
    }
    function parseTerminalAuditInfo(v) {
      assertRecord(v, "audit");
      assertKeys(v, /* @__PURE__ */ new Set([
        "id",
        "sessionId",
        "clientId",
        "event",
        "identityId",
        "actorName",
        "source",
        "result",
        "reason",
        "createdAt"
      ]), "audit");
      assertString(v.id, "audit.id", 128);
      assertSessionId(v.sessionId);
      assertString(v.clientId, "clientId", 128);
      if (!isTerminalAuditEventName(v.event))
        throw new TerminalProtocolError("audit.event \u4E0D\u53D7\u652F\u6301");
      for (const key of ["identityId", "actorName", "source"]) {
        if (v[key] !== null)
          assertOptionalString(v[key], key, 128);
      }
      if (v.result !== "ok" && v.result !== "error")
        throw new TerminalProtocolError("audit.result \u4E0D\u53D7\u652F\u6301");
      if (v.reason !== null)
        assertOptionalString(v.reason, "audit.reason", 200);
      assertDate(v.createdAt, "createdAt");
      return v;
    }
    function parseTerminalSessionCreateRequest(v) {
      assertRecord(v, "create");
      assertKeys(v, /* @__PURE__ */ new Set(["shellId", "cols", "rows", "parentRemoteDevSessionId"]), "create");
      assertString(v.shellId, "shellId", 64);
      if (typeof v.cols !== "number" || typeof v.rows !== "number" || !isValidTerminalSize(v.cols, v.rows)) {
        throw new TerminalProtocolError("create \u5C3A\u5BF8\u975E\u6CD5");
      }
      if (v.parentRemoteDevSessionId !== void 0) {
        assertString(v.parentRemoteDevSessionId, "parentRemoteDevSessionId", 128);
      }
      return v;
    }
    var CLIENT_REQUEST_KEYS = {
      "shells.list": /* @__PURE__ */ new Set(["requestId", "action"]),
      "session.create": /* @__PURE__ */ new Set([
        "requestId",
        "action",
        "sessionId",
        "shellId",
        "cols",
        "rows"
      ]),
      "session.attach": /* @__PURE__ */ new Set(["requestId", "action", "sessionId"]),
      "session.detach": /* @__PURE__ */ new Set(["requestId", "action", "sessionId"]),
      "session.input": /* @__PURE__ */ new Set(["requestId", "action", "sessionId", "data"]),
      "session.resize": /* @__PURE__ */ new Set([
        "requestId",
        "action",
        "sessionId",
        "cols",
        "rows"
      ]),
      "session.snapshot": /* @__PURE__ */ new Set(["requestId", "action", "sessionId"]),
      "session.close": /* @__PURE__ */ new Set(["requestId", "action", "sessionId", "reason"])
    };
    function parseTerminalClientRequest(v) {
      assertRecord(v, "request");
      assertRequestId(v.requestId);
      if (typeof v.action !== "string" || !(v.action in CLIENT_REQUEST_KEYS)) {
        throw new TerminalProtocolError(`\u672A\u77E5 action ${String(v.action)}`);
      }
      const action = v.action;
      assertKeys(v, CLIENT_REQUEST_KEYS[action], `request.${action}`);
      switch (action) {
        case "shells.list":
          return v;
        case "session.create":
          assertSessionId(v.sessionId);
          assertString(v.shellId, "shellId", 64);
          assertTerminalSize(v, "create");
          break;
        case "session.attach":
        case "session.detach":
        case "session.snapshot":
          assertSessionId(v.sessionId);
          break;
        case "session.input": {
          assertSessionId(v.sessionId);
          assertString(v.data, "data", exports2.TerminalLimits.maxInputBytes);
          break;
        }
        case "session.resize":
          assertSessionId(v.sessionId);
          assertTerminalSize(v, "resize");
          break;
        case "session.close": {
          assertSessionId(v.sessionId);
          if (v.reason !== "closed" && v.reason !== "expired")
            throw new TerminalProtocolError("close.reason \u4E0D\u53D7\u652F\u6301");
          break;
        }
      }
      return v;
    }
    function parseTerminalClientResponse(v) {
      assertRecord(v, "response");
      assertRequestId(v.requestId);
      if (typeof v.ok !== "boolean")
        throw new TerminalProtocolError("response.ok \u5FC5\u987B\u662F\u5E03\u5C14");
      if (v.ok === false) {
        assertKeys(v, /* @__PURE__ */ new Set(["requestId", "ok", "error"]), "response");
        assertRecord(v.error, "response.error");
        assertKeys(v.error, /* @__PURE__ */ new Set(["code", "message"]), "response.error");
        assertErrorCode(v.error.code, "response.error.code");
        assertString(v.error.message, "response.error.message", 200);
        return v;
      }
      if (typeof v.action !== "string")
        throw new TerminalProtocolError("response.action \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      switch (v.action) {
        case "shells.list": {
          assertKeys(v, /* @__PURE__ */ new Set(["requestId", "ok", "action", "shells"]), "response");
          if (!Array.isArray(v.shells) || v.shells.length > 10)
            throw new TerminalProtocolError("response.shells \u5FC5\u987B\u662F\u6570\u7EC4");
          for (const shell of v.shells)
            parseTerminalShellInfo(shell);
          return v;
        }
        case "session.create": {
          assertKeys(v, /* @__PURE__ */ new Set(["requestId", "ok", "action", "sessionId", "status"]), "response");
          assertSessionId(v.sessionId);
          if (v.status !== "active" && v.status !== "detached")
            throw new TerminalProtocolError("create.status \u4E0D\u53D7\u652F\u6301");
          return v;
        }
        case "session.attach":
        case "session.snapshot": {
          assertKeys(v, /* @__PURE__ */ new Set([
            "requestId",
            "ok",
            "action",
            "sessionId",
            "snapshot",
            "snapshotSeq",
            "cols",
            "rows",
            "historyTruncated"
          ]), "response");
          assertSessionId(v.sessionId);
          assertString(v.snapshot, "snapshot", exports2.TerminalLimits.maxSnapshotBytes);
          if (typeof v.snapshotSeq !== "number" || !Number.isInteger(v.snapshotSeq) || v.snapshotSeq < 0) {
            throw new TerminalProtocolError("snapshotSeq \u5FC5\u987B\u662F\u6B63\u6574\u6570");
          }
          assertTerminalSize(v, "response");
          if (typeof v.historyTruncated !== "boolean")
            throw new TerminalProtocolError("historyTruncated \u5FC5\u987B\u662F\u5E03\u5C14");
          return v;
        }
        case "session.detach":
        case "session.input": {
          assertKeys(v, /* @__PURE__ */ new Set(["requestId", "ok", "action", "sessionId"]), "response");
          assertSessionId(v.sessionId);
          return v;
        }
        case "session.resize": {
          assertKeys(v, /* @__PURE__ */ new Set(["requestId", "ok", "action", "sessionId", "cols", "rows"]), "response");
          assertSessionId(v.sessionId);
          assertTerminalSize(v, "response");
          return v;
        }
        case "session.close": {
          assertKeys(v, /* @__PURE__ */ new Set(["requestId", "ok", "action", "sessionId", "status"]), "response");
          assertSessionId(v.sessionId);
          if (v.status !== "closed")
            throw new TerminalProtocolError("close.status \u4E0D\u53D7\u652F\u6301");
          return v;
        }
        default:
          throw new TerminalProtocolError(`\u672A\u77E5 action ${String(v.action)}`);
      }
    }
    function parseTerminalOutputChunk(v) {
      assertRecord(v, "chunk");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "seq", "data"]), "chunk");
      assertSessionId(v.sessionId);
      if (typeof v.seq !== "number" || !Number.isInteger(v.seq) || v.seq < 1) {
        throw new TerminalProtocolError("chunk.seq \u5FC5\u987B\u662F\u6B63\u6574\u6570");
      }
      assertString(v.data, "data", exports2.TerminalLimits.maxOutputChunkBytes);
      return v;
    }
    function parseTerminalExitReport(v) {
      assertRecord(v, "exit");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "exitCode"]), "exit");
      assertSessionId(v.sessionId);
      if (typeof v.exitCode !== "number" || !Number.isInteger(v.exitCode)) {
        throw new TerminalProtocolError("exit.exitCode \u5FC5\u987B\u662F\u6574\u6570");
      }
      return v;
    }
    function parseTerminalStateReport(v) {
      assertRecord(v, "state");
      assertKeys(v, /* @__PURE__ */ new Set(["clientId", "generationId", "sessions"]), "state");
      assertString(v.clientId, "clientId", 128);
      assertString(v.generationId, "generationId", 128);
      if (!Array.isArray(v.sessions) || v.sessions.length > exports2.TerminalLimits.maxStateSessions) {
        throw new TerminalProtocolError("state.sessions \u6570\u91CF\u8D85\u8FC7\u4E0A\u9650");
      }
      const seen = /* @__PURE__ */ new Set();
      for (const raw of v.sessions) {
        assertRecord(raw, "state.sessions[]");
        assertKeys(raw, /* @__PURE__ */ new Set([
          "sessionId",
          "shellId",
          "status",
          "cols",
          "rows",
          "lastSeq",
          "detachedAt",
          "expiresAt"
        ]), "state.sessions[]");
        assertSessionId(raw.sessionId);
        if (seen.has(raw.sessionId))
          throw new TerminalProtocolError("state.sessions \u542B\u91CD\u590D sessionId");
        seen.add(raw.sessionId);
        assertString(raw.shellId, "shellId", 64);
        if (raw.status !== "active" && raw.status !== "detached") {
          throw new TerminalProtocolError("state.sessions[].status \u4E0D\u53D7\u652F\u6301");
        }
        assertTerminalSize(raw, "state.sessions[]");
        if (typeof raw.lastSeq !== "number" || !Number.isInteger(raw.lastSeq) || raw.lastSeq < 0) {
          throw new TerminalProtocolError("state.sessions[].lastSeq \u5FC5\u987B\u662F\u6B63\u6574\u6570");
        }
        assertOptionalDate(raw.detachedAt, "state.sessions[].detachedAt");
        assertOptionalDate(raw.expiresAt, "state.sessions[].expiresAt");
      }
      return v;
    }
    function parseTerminalStateAck(v) {
      assertRecord(v, "ack");
      assertKeys(v, /* @__PURE__ */ new Set(["acceptedSessionIds", "closeSessionIds"]), "ack");
      for (const key of ["acceptedSessionIds", "closeSessionIds"]) {
        if (!Array.isArray(v[key]))
          throw new TerminalProtocolError(`ack.${key} \u5FC5\u987B\u662F\u6570\u7EC4`);
        for (const id of v[key]) {
          if (typeof id !== "string" || id.length === 0 || id.length > 128) {
            throw new TerminalProtocolError(`ack.${key} \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
          }
        }
      }
      return v;
    }
    function parseTerminalBrowserAttach(v) {
      assertRecord(v, "attach");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "reconnectToken"]), "attach");
      assertSessionId(v.sessionId);
      if (v.reconnectToken !== void 0)
        assertString(v.reconnectToken, "reconnectToken", 128);
      return v;
    }
    function parseTerminalBrowserInput(v) {
      assertRecord(v, "input");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "attachmentId", "data"]), "input");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      assertString(v.data, "data", exports2.TerminalLimits.maxInputBytes);
      return v;
    }
    function parseTerminalBrowserResize(v) {
      assertRecord(v, "resize");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "attachmentId", "cols", "rows"]), "resize");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      assertTerminalSize(v, "resize");
      return v;
    }
    function parseTerminalBrowserTakeover(v) {
      assertRecord(v, "takeover");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "attachmentId"]), "takeover");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      return v;
    }
    function parseTerminalBrowserDetach(v) {
      assertRecord(v, "detach");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "attachmentId"]), "detach");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      return v;
    }
    function parseTerminalBrowserAckOutput(v) {
      assertRecord(v, "ack-output");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "attachmentId", "seq"]), "ack-output");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      if (typeof v.seq !== "number" || !Number.isInteger(v.seq) || v.seq < 0) {
        throw new TerminalProtocolError("ack-output.seq \u5FC5\u987B\u662F\u6B63\u6574\u6570");
      }
      return v;
    }
    function parseTerminalBrowserResync(v) {
      assertRecord(v, "resync");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "attachmentId"]), "resync");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      return v;
    }
    function parseTerminalBrowserAttached(v) {
      assertRecord(v, "attached");
      assertKeys(v, /* @__PURE__ */ new Set([
        "sessionId",
        "attachmentId",
        "reconnectToken",
        "mode",
        "controlProtectedUntil"
      ]), "attached");
      assertSessionId(v.sessionId);
      assertString(v.attachmentId, "attachmentId", 128);
      assertString(v.reconnectToken, "reconnectToken", 128);
      if (v.mode !== "operator" && v.mode !== "viewer")
        throw new TerminalProtocolError("attached.mode \u4E0D\u53D7\u652F\u6301");
      if (v.controlProtectedUntil !== null)
        assertOptionalDate(v.controlProtectedUntil, "controlProtectedUntil");
      return v;
    }
    function parseTerminalSnapshotMessage(v) {
      assertRecord(v, "snapshot");
      assertKeys(v, /* @__PURE__ */ new Set([
        "sessionId",
        "snapshot",
        "snapshotSeq",
        "cols",
        "rows",
        "historyTruncated"
      ]), "snapshot");
      assertSessionId(v.sessionId);
      assertString(v.snapshot, "snapshot", exports2.TerminalLimits.maxSnapshotBytes);
      if (typeof v.snapshotSeq !== "number" || !Number.isInteger(v.snapshotSeq) || v.snapshotSeq < 0) {
        throw new TerminalProtocolError("snapshot.snapshotSeq \u5FC5\u987B\u662F\u6B63\u6574\u6570");
      }
      assertTerminalSize(v, "snapshot");
      if (typeof v.historyTruncated !== "boolean")
        throw new TerminalProtocolError("snapshot.historyTruncated \u5FC5\u987B\u662F\u5E03\u5C14");
      return v;
    }
    function parseTerminalControlState(v) {
      assertRecord(v, "control");
      assertKeys(v, /* @__PURE__ */ new Set([
        "sessionId",
        "mode",
        "operatorName",
        "controlProtectedUntil",
        "canTakeover"
      ]), "control");
      assertSessionId(v.sessionId);
      if (v.mode !== "operator" && v.mode !== "viewer")
        throw new TerminalProtocolError("control.mode \u4E0D\u53D7\u652F\u6301");
      if (v.operatorName !== null)
        assertOptionalString(v.operatorName, "operatorName", 128);
      if (v.controlProtectedUntil !== null)
        assertOptionalDate(v.controlProtectedUntil, "controlProtectedUntil");
      if (typeof v.canTakeover !== "boolean")
        throw new TerminalProtocolError("control.canTakeover \u5FC5\u987B\u662F\u5E03\u5C14");
      return v;
    }
    function parseTerminalSessionStateMessage(v) {
      assertRecord(v, "state-message");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "status", "reason"]), "state-message");
      assertSessionId(v.sessionId);
      if (!isTerminalSessionStatus(v.status))
        throw new TerminalProtocolError("state-message.status \u4E0D\u53D7\u652F\u6301");
      if (v.reason !== void 0)
        assertString(v.reason, "reason", 200);
      return v;
    }
    function parseTerminalError(v) {
      assertRecord(v, "error");
      assertKeys(v, /* @__PURE__ */ new Set(["sessionId", "code", "message"]), "error");
      assertString(v.sessionId, "sessionId", 128);
      assertErrorCode(v.code, "error.code");
      assertString(v.message, "message", 200);
      return v;
    }
  }
});

// ../shared/dist/job-log.js
var require_job_log = __commonJS({
  "../shared/dist/job-log.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.JobLogProtocolError = exports2.JOB_LOG_LIMITS = exports2.JOB_LOG_LEVELS = exports2.JOB_LOG_CLIENT_EVENTS = exports2.JOB_LOG_SERVER_EVENTS = void 0;
    exports2.parseJobLogLine = parseJobLogLine;
    exports2.JOB_LOG_SERVER_EVENTS = [
      "created",
      "dispatched",
      "output_first",
      "cancel_requested",
      "cancel_confirmed",
      "cancel_failed",
      "client_offline",
      "reconciled",
      "frp_confirm",
      "orphaned",
      "settled"
    ];
    exports2.JOB_LOG_CLIENT_EVENTS = [
      "received",
      "spawned",
      "exited",
      "local_settled",
      "cancel_received",
      "kill_failed",
      "drain_timeout"
    ];
    exports2.JOB_LOG_LEVELS = ["info", "warn", "error"];
    exports2.JOB_LOG_LIMITS = {
      /** jobId 最大长度（UUID 36，留余量给未来前缀）。 */
      maxJobId: 100,
      /** code 最大长度。 */
      maxCode: 64,
      /** message 最大长度（已脱敏文本）。 */
      maxMessage: 200,
      /** data 最多键数。 */
      maxDataKeys: 8,
      /** data 序列化后的最大字节数。 */
      maxDataBytes: 1024,
      /** 单个字符串型 data 值的最大长度。 */
      maxDataValue: 200,
      /** 每 Job 事件上限（超出时优先裁剪最旧的非 error 事件）。 */
      maxEventsPerJob: 200,
      /** 每 Job 允许的 Client 相位事件上限。 */
      maxClientEventsPerJob: 8,
      /** 每 Client 每分钟允许的相位事件数。 */
      clientEventsPerMinute: 30,
      /** 事件全局保留天数。 */
      retentionDays: 30
    };
    var JobLogProtocolError = class extends Error {
      code = "JOB_LOG_INVALID";
      constructor(message) {
        super(message);
        this.name = "JobLogProtocolError";
      }
    };
    exports2.JobLogProtocolError = JobLogProtocolError;
    var JOB_LOG_LINE_KEYS = /* @__PURE__ */ new Set([
      "jobId",
      "event",
      "level",
      "code",
      "message",
      "data",
      "clientAt"
    ]);
    function isPlainRecord(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function requireShortString(value, field, maxLength) {
      if (typeof value !== "string" || value === "") {
        throw new JobLogProtocolError(`${field} must be a non-empty string`);
      }
      if (value.length > maxLength) {
        throw new JobLogProtocolError(`${field} exceeds ${maxLength} characters`);
      }
      return value;
    }
    function optionalShortString(value, field, maxLength) {
      if (value === void 0)
        return void 0;
      return requireShortString(value, field, maxLength);
    }
    function parseData(value) {
      if (value === void 0)
        return void 0;
      if (!isPlainRecord(value)) {
        throw new JobLogProtocolError("data must be a flat object");
      }
      const entries = Object.entries(value);
      if (entries.length > exports2.JOB_LOG_LIMITS.maxDataKeys) {
        throw new JobLogProtocolError(`data exceeds ${exports2.JOB_LOG_LIMITS.maxDataKeys} keys`);
      }
      const data = {};
      for (const [key, item] of entries) {
        if (key === "" || key.length > 64) {
          throw new JobLogProtocolError("data keys must be 1-64 characters");
        }
        if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
          if (typeof item === "string" && item.length > exports2.JOB_LOG_LIMITS.maxDataValue) {
            throw new JobLogProtocolError(`data.${key} exceeds ${exports2.JOB_LOG_LIMITS.maxDataValue} characters`);
          }
          if (typeof item === "number" && !Number.isFinite(item)) {
            throw new JobLogProtocolError(`data.${key} must be finite`);
          }
          data[key] = item;
          continue;
        }
        throw new JobLogProtocolError(`data.${key} must be a string, number or boolean`);
      }
      if (JSON.stringify(data).length > exports2.JOB_LOG_LIMITS.maxDataBytes) {
        throw new JobLogProtocolError(`data exceeds ${exports2.JOB_LOG_LIMITS.maxDataBytes} bytes`);
      }
      return data;
    }
    function parseJobLogLine(input) {
      if (!isPlainRecord(input)) {
        throw new JobLogProtocolError("job log line must be an object");
      }
      for (const key of Object.keys(input)) {
        if (!JOB_LOG_LINE_KEYS.has(key)) {
          throw new JobLogProtocolError(`unknown field: ${key}`);
        }
      }
      const jobId = requireShortString(input.jobId, "jobId", exports2.JOB_LOG_LIMITS.maxJobId);
      const event = input.event;
      if (typeof event !== "string" || !exports2.JOB_LOG_CLIENT_EVENTS.includes(event)) {
        throw new JobLogProtocolError("event is not a client job log event");
      }
      let level;
      if (input.level !== void 0) {
        if (typeof input.level !== "string" || !exports2.JOB_LOG_LEVELS.includes(input.level)) {
          throw new JobLogProtocolError("level must be info, warn or error");
        }
        level = input.level;
      }
      const code = optionalShortString(input.code, "code", exports2.JOB_LOG_LIMITS.maxCode);
      const message = optionalShortString(input.message, "message", exports2.JOB_LOG_LIMITS.maxMessage);
      const data = parseData(input.data);
      let clientAt;
      if (input.clientAt !== void 0) {
        clientAt = requireShortString(input.clientAt, "clientAt", 64);
        if (Number.isNaN(Date.parse(clientAt))) {
          throw new JobLogProtocolError("clientAt must be an ISO 8601 timestamp");
        }
      }
      const line = {
        jobId,
        event
      };
      if (level !== void 0)
        line.level = level;
      if (code !== void 0)
        line.code = code;
      if (message !== void 0)
        line.message = message;
      if (data !== void 0)
        line.data = data;
      if (clientAt !== void 0)
        line.clientAt = clientAt;
      return line;
    }
  }
});

// ../shared/dist/frp-runtime.js
var require_frp_runtime = __commonJS({
  "../shared/dist/frp-runtime.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.FRP_RECONCILE_PROTOCOL_VERSION = void 0;
    exports2.parseFrpCapabilityStatus = parseFrpCapabilityStatus;
    exports2.parseFrpRuntimeStateReport = parseFrpRuntimeStateReport;
    exports2.parseFrpReconcilePayload = parseFrpReconcilePayload;
    exports2.parseFrpRuntimeStateAck = parseFrpRuntimeStateAck;
    exports2.parseFrpReconcileResult = parseFrpReconcileResult;
    exports2.FRP_RECONCILE_PROTOCOL_VERSION = 1;
    function rtString(value, field, maxLength) {
      if (typeof value !== "string" || value.length < 1 || value.length > maxLength) {
        throw new Error(`${field} \u683C\u5F0F\u65E0\u6548`);
      }
      return value;
    }
    function rtPort(value, field) {
      if (!Number.isInteger(value) || value < 1 || value > 65535) {
        throw new Error(`${field} \u5FC5\u987B\u662F 1\u201365535 \u7684\u6574\u6570`);
      }
      return value;
    }
    function rtNonNegativeInt(value, field) {
      if (!Number.isInteger(value) || value < 0) {
        throw new Error(`${field} \u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570`);
      }
      return value;
    }
    function rtAttempt(value, field) {
      if (value !== 0 && value !== 1 && value !== 2) {
        throw new Error(`${field} \u5FC5\u987B\u662F 0\u30011 \u6216 2`);
      }
      return value;
    }
    function rtBoolean(value, field) {
      if (typeof value !== "boolean") {
        throw new Error(`${field} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
      }
      return value;
    }
    function rtRecord(value, field) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`${field} \u5FC5\u987B\u662F\u5BF9\u8C61`);
      }
      return value;
    }
    function rtExactKeys(input, allowed, field) {
      for (const key of Object.keys(input)) {
        if (!allowed.includes(key)) {
          throw new Error(`${field} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function rtParseMapping(value, field) {
      const input = rtRecord(value, field);
      rtExactKeys(input, ["mappingId", "name", "proxyType", "localIp", "localPort", "remotePort", "customDomain"], field);
      const proxyType = input.proxyType;
      if (proxyType !== "tcp" && proxyType !== "http" && proxyType !== "https") {
        throw new Error(`${field}.proxyType \u5FC5\u987B\u662F tcp\u3001http \u6216 https`);
      }
      return {
        mappingId: rtString(input.mappingId, `${field}.mappingId`, 128),
        name: rtString(input.name, `${field}.name`, 128),
        proxyType,
        localIp: rtString(input.localIp, `${field}.localIp`, 255),
        localPort: rtPort(input.localPort, `${field}.localPort`),
        remotePort: input.remotePort === null || input.remotePort === void 0 ? null : rtPort(input.remotePort, `${field}.remotePort`),
        customDomain: input.customDomain === null || input.customDomain === void 0 ? null : rtString(input.customDomain, `${field}.customDomain`, 253)
      };
    }
    function rtParseMappings(value, field) {
      if (!Array.isArray(value)) {
        throw new Error(`${field} \u5FC5\u987B\u662F\u6570\u7EC4`);
      }
      return value.map((item, i) => rtParseMapping(item, `${field}[${i}]`));
    }
    function rtParseEndpoint(value, field) {
      if (value === null || value === void 0)
        return null;
      const input = rtRecord(value, field);
      rtExactKeys(input, ["serverAddr", "serverPort"], field);
      return {
        serverAddr: rtString(input.serverAddr, `${field}.serverAddr`, 255),
        serverPort: rtPort(input.serverPort, `${field}.serverPort`)
      };
    }
    function parseFrpCapabilityStatus(value) {
      const input = rtRecord(value, "frp capability");
      rtExactKeys(input, ["available", "reconcileProtocolVersion", "code", "message"], "frp capability");
      const available = rtBoolean(input.available, "available");
      const result = { available };
      if (input.reconcileProtocolVersion !== void 0) {
        if (input.reconcileProtocolVersion !== exports2.FRP_RECONCILE_PROTOCOL_VERSION) {
          throw new Error("reconcileProtocolVersion \u5FC5\u987B\u662F 1");
        }
        result.reconcileProtocolVersion = exports2.FRP_RECONCILE_PROTOCOL_VERSION;
      }
      if (input.code !== void 0) {
        if (input.code !== "FRPC_NOT_FOUND") {
          throw new Error("code \u5FC5\u987B\u662F FRPC_NOT_FOUND");
        }
        result.code = "FRPC_NOT_FOUND";
      }
      if (input.message !== void 0) {
        result.message = rtString(input.message, "message", 255);
      }
      return result;
    }
    function parseFrpRuntimeStateReport(value) {
      const input = rtRecord(value, "frp runtime state");
      rtExactKeys(input, [
        "clientId",
        "connectionGeneration",
        "runtimeGeneration",
        "status",
        "processRunning",
        "recoveryOwner",
        "attempt",
        "frpsEndpoint",
        "mappings",
        "errorCode",
        "errorMessage"
      ], "frp runtime state");
      const status = input.status;
      if (status !== "stopped" && status !== "starting" && status !== "running" && status !== "retrying" && status !== "failed") {
        throw new Error("status \u5FC5\u987B\u662F stopped\u3001starting\u3001running\u3001retrying \u6216 failed");
      }
      const recoveryOwner = input.recoveryOwner;
      if (recoveryOwner !== null && recoveryOwner !== "client" && recoveryOwner !== "server") {
        throw new Error("recoveryOwner \u5FC5\u987B\u662F null\u3001client \u6216 server");
      }
      const result = {
        clientId: rtString(input.clientId, "clientId", 128),
        connectionGeneration: rtString(input.connectionGeneration, "connectionGeneration", 128),
        runtimeGeneration: rtNonNegativeInt(input.runtimeGeneration, "runtimeGeneration"),
        status,
        processRunning: rtBoolean(input.processRunning, "processRunning"),
        recoveryOwner,
        attempt: rtAttempt(input.attempt, "attempt"),
        frpsEndpoint: rtParseEndpoint(input.frpsEndpoint, "frpsEndpoint"),
        mappings: rtParseMappings(input.mappings, "mappings")
      };
      if (input.errorCode !== void 0) {
        result.errorCode = rtString(input.errorCode, "errorCode", 128);
      }
      if (input.errorMessage !== void 0) {
        result.errorMessage = rtString(input.errorMessage, "errorMessage", 255);
      }
      return result;
    }
    function parseFrpReconcilePayload(value) {
      const input = rtRecord(value, "frp reconcile payload");
      rtExactKeys(input, [
        "connectionGeneration",
        "expectedRuntimeGeneration",
        "attempt",
        "timeoutSeconds",
        "frpsInfo",
        "mappings",
        "preservedMappings"
      ], "frp reconcile payload");
      const frpsInfo = rtRecord(input.frpsInfo, "frpsInfo");
      rtExactKeys(frpsInfo, ["serverAddr", "serverPort", "authToken"], "frpsInfo");
      return {
        connectionGeneration: rtString(input.connectionGeneration, "connectionGeneration", 128),
        expectedRuntimeGeneration: rtNonNegativeInt(input.expectedRuntimeGeneration, "expectedRuntimeGeneration"),
        attempt: rtAttempt(input.attempt, "attempt"),
        timeoutSeconds: rtPort(input.timeoutSeconds, "timeoutSeconds"),
        frpsInfo: {
          serverAddr: rtString(frpsInfo.serverAddr, "frpsInfo.serverAddr", 255),
          serverPort: rtPort(frpsInfo.serverPort, "frpsInfo.serverPort"),
          authToken: rtString(frpsInfo.authToken, "frpsInfo.authToken", 255)
        },
        mappings: rtParseMappings(input.mappings, "mappings"),
        preservedMappings: rtParseMappings(input.preservedMappings, "preservedMappings")
      };
    }
    function parseFrpRuntimeStateAck(value) {
      const input = rtRecord(value, "frp state ack");
      rtExactKeys(input, ["connectionGeneration", "accepted", "action"], "frp state ack");
      const action = input.action;
      if (action !== "none" && action !== "client-retrying" && action !== "server-reconciling" && action !== "stale") {
        throw new Error("action \u5FC5\u987B\u662F none\u3001client-retrying\u3001server-reconciling \u6216 stale");
      }
      return {
        connectionGeneration: rtString(input.connectionGeneration, "connectionGeneration", 128),
        accepted: rtBoolean(input.accepted, "accepted"),
        action
      };
    }
    function parseFrpReconcileResult(value) {
      const input = rtRecord(value, "frp reconcile result");
      rtExactKeys(input, ["connectionGeneration", "runtimeGeneration", "status", "loadedMappingIds"], "frp reconcile result");
      const status = input.status;
      if (status !== "running" && status !== "failed") {
        throw new Error("status \u5FC5\u987B\u662F running \u6216 failed");
      }
      if (!Array.isArray(input.loadedMappingIds) || input.loadedMappingIds.some((id) => typeof id !== "string")) {
        throw new Error("loadedMappingIds \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
      }
      return {
        connectionGeneration: rtString(input.connectionGeneration, "connectionGeneration", 128),
        runtimeGeneration: rtNonNegativeInt(input.runtimeGeneration, "runtimeGeneration"),
        status,
        loadedMappingIds: input.loadedMappingIds
      };
    }
  }
});

// ../shared/dist/projectforge.js
var require_projectforge = __commonJS({
  "../shared/dist/projectforge.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.PROJECTFORGE_PROJECT_STATUSES = exports2.PROJECTFORGE_MUTATING_COMMANDS = exports2.PROJECTFORGE_COMMANDS = exports2.ProjectForgeProtocolError = exports2.PROJECTFORGE_ERROR_CODES = exports2.PROJECTFORGE_MAX_SYNC_PROJECTS = exports2.PROJECTFORGE_MAX_TIMEOUT_MS = exports2.PROJECTFORGE_MIN_TIMEOUT_MS = exports2.PROJECTFORGE_DEFAULT_TIMEOUT_MS = exports2.PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH = exports2.PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH = exports2.PROJECTFORGE_LOCAL_ENDPOINT_VERSION = exports2.PROJECTFORGE_LOCAL_DEFAULT_PORT = exports2.PROJECTFORGE_PROTOCOL_VERSION = exports2.PROJECTFORGE_CAPABILITY = void 0;
    exports2.isProjectForgeCommand = isProjectForgeCommand;
    exports2.normalizeProjectForgeTimeout = normalizeProjectForgeTimeout;
    exports2.parseProjectForgeCapabilityStatus = parseProjectForgeCapabilityStatus;
    exports2.parseWorkspaceUpsertInput = parseWorkspaceUpsertInput;
    exports2.parseProjectForgeInvokeInput = parseProjectForgeInvokeInput;
    exports2.parseProjectForgeClientRequest = parseProjectForgeClientRequest;
    exports2.parseProjectForgeClientResponse = parseProjectForgeClientResponse;
    exports2.parseProjectForgeProjectSummary = parseProjectForgeProjectSummary;
    exports2.parseProjectForgeProjectsSync = parseProjectForgeProjectsSync;
    exports2.validateProjectForgeLocalToken = validateProjectForgeLocalToken;
    exports2.parseProjectForgeLocalAuthSyncPayload = parseProjectForgeLocalAuthSyncPayload;
    exports2.parseProjectForgeLocalAuthSetInput = parseProjectForgeLocalAuthSetInput;
    exports2.parseProjectForgeLocalEndpointPointer = parseProjectForgeLocalEndpointPointer;
    exports2.parseProjectForgeLocalInvokeRequest = parseProjectForgeLocalInvokeRequest;
    exports2.PROJECTFORGE_CAPABILITY = "projectforge";
    exports2.PROJECTFORGE_PROTOCOL_VERSION = 1;
    exports2.PROJECTFORGE_LOCAL_DEFAULT_PORT = 28765;
    exports2.PROJECTFORGE_LOCAL_ENDPOINT_VERSION = 1;
    exports2.PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH = 24;
    exports2.PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH = 256;
    exports2.PROJECTFORGE_DEFAULT_TIMEOUT_MS = 3e4;
    exports2.PROJECTFORGE_MIN_TIMEOUT_MS = 1e3;
    exports2.PROJECTFORGE_MAX_TIMEOUT_MS = 18e4;
    exports2.PROJECTFORGE_MAX_SYNC_PROJECTS = 1e3;
    exports2.PROJECTFORGE_ERROR_CODES = {
      CLIENT_OFFLINE: "PF_CLIENT_OFFLINE",
      UNSUPPORTED: "PF_UNSUPPORTED",
      BINARY_NOT_FOUND: "PF_BINARY_NOT_FOUND",
      SCHEMA_MISMATCH: "PF_SCHEMA_MISMATCH",
      REQUEST_TIMEOUT: "PF_REQUEST_TIMEOUT",
      PROTOCOL_INVALID: "PF_PROTOCOL_INVALID",
      COMMAND_FAILED: "PF_COMMAND_FAILED",
      RESPONSE_TOO_LARGE: "PF_RESPONSE_TOO_LARGE",
      WORKSPACE_NOT_FOUND: "PF_WORKSPACE_NOT_FOUND",
      PROJECT_NOT_FOUND: "PF_PROJECT_NOT_FOUND",
      UNAUTHORIZED: "PF_UNAUTHORIZED",
      LOCAL_AUTH_NOT_READY: "PF_LOCAL_AUTH_NOT_READY"
    };
    var ProjectForgeProtocolError = class extends Error {
      code = exports2.PROJECTFORGE_ERROR_CODES.PROTOCOL_INVALID;
      constructor(message) {
        super(message);
        this.name = "ProjectForgeProtocolError";
      }
    };
    exports2.ProjectForgeProtocolError = ProjectForgeProtocolError;
    exports2.PROJECTFORGE_COMMANDS = [
      // 工作区治理（由 Server 统一管理，Client 持久化）
      "ListWorkspaces",
      "UpsertWorkspace",
      "RemoveWorkspace",
      "SetActiveWorkspace",
      // 工程与待办/报告
      "CreateProject",
      "ListProjects",
      "SearchProjects",
      "GetProject",
      "UpdateTodos",
      "SubmitReport",
      "DeleteProjects",
      "RestoreProjects",
      "PurgeProjects",
      // 代码检索与链路分析
      "ReadCode",
      "Outline",
      "FindSymbol",
      "References",
      "Trace",
      "Query",
      // 原子编辑与代码搬运
      "EditCode",
      "ResolveEdit",
      "CreateFile",
      "RemoveFile",
      "MoveFile",
      "MoveCode",
      "CopyCode",
      // 历史与回退
      "Rollback",
      "SearchHistory",
      "GetNodeDiff",
      // 试跑与终端执行
      "EvalSymbol",
      "Bash"
    ];
    exports2.PROJECTFORGE_MUTATING_COMMANDS = /* @__PURE__ */ new Set([
      "CreateProject",
      "UpdateTodos",
      "SubmitReport",
      "DeleteProjects",
      "RestoreProjects",
      "PurgeProjects",
      "EditCode",
      "ResolveEdit",
      "CreateFile",
      "RemoveFile",
      "MoveFile",
      "MoveCode",
      "CopyCode",
      "Rollback"
    ]);
    exports2.PROJECTFORGE_PROJECT_STATUSES = [
      "active",
      "review",
      "accepted"
    ];
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function requireNonEmptyString(value, field, maxLength) {
      if (typeof value !== "string") {
        throw new ProjectForgeProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
      }
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.length > maxLength) {
        throw new ProjectForgeProtocolError(`${field} \u957F\u5EA6\u5FC5\u987B\u5728 1-${maxLength} \u4E4B\u95F4`);
      }
      if (trimmed.includes("\0")) {
        throw new ProjectForgeProtocolError(`${field} \u4E0D\u80FD\u5305\u542B NUL \u5B57\u8282`);
      }
      return trimmed;
    }
    function optionalString(value, field, maxLength) {
      if (value === void 0 || value === null)
        return null;
      if (typeof value !== "string") {
        throw new ProjectForgeProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32\u6216 null`);
      }
      if (value.includes("\0")) {
        throw new ProjectForgeProtocolError(`${field} \u4E0D\u80FD\u5305\u542B NUL \u5B57\u8282`);
      }
      return value.slice(0, maxLength);
    }
    function isProjectForgeCommand(value) {
      return typeof value === "string" && exports2.PROJECTFORGE_COMMANDS.includes(value);
    }
    function normalizeProjectForgeTimeout(value) {
      if (value === void 0)
        return exports2.PROJECTFORGE_DEFAULT_TIMEOUT_MS;
      if (typeof value !== "number" || !Number.isInteger(value) || value < exports2.PROJECTFORGE_MIN_TIMEOUT_MS || value > exports2.PROJECTFORGE_MAX_TIMEOUT_MS) {
        throw new ProjectForgeProtocolError(`timeoutMs \u5FC5\u987B\u4E3A ${exports2.PROJECTFORGE_MIN_TIMEOUT_MS}-${exports2.PROJECTFORGE_MAX_TIMEOUT_MS} \u7684\u6574\u6570`);
      }
      return value;
    }
    function parseProjectForgeCapabilityStatus(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("projectforge capability \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set([
        "available",
        "protocolVersion",
        "serviceSchemaVersion",
        "binaryFound",
        "workspaceCount",
        "localPort",
        "code"
      ]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`projectforge capability \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (typeof value.available !== "boolean") {
        throw new ProjectForgeProtocolError("projectforge.available \u5FC5\u987B\u4E3A boolean");
      }
      if (typeof value.protocolVersion !== "number" || !Number.isInteger(value.protocolVersion) || value.protocolVersion < 1) {
        throw new ProjectForgeProtocolError("projectforge.protocolVersion \u5FC5\u987B\u4E3A\u6B63\u6574\u6570");
      }
      if (typeof value.binaryFound !== "boolean") {
        throw new ProjectForgeProtocolError("projectforge.binaryFound \u5FC5\u987B\u4E3A boolean");
      }
      if (typeof value.workspaceCount !== "number" || !Number.isInteger(value.workspaceCount) || value.workspaceCount < 0) {
        throw new ProjectForgeProtocolError("projectforge.workspaceCount \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570");
      }
      let serviceSchemaVersion;
      if (value.serviceSchemaVersion !== void 0) {
        if (typeof value.serviceSchemaVersion !== "number" || !Number.isInteger(value.serviceSchemaVersion) || value.serviceSchemaVersion < 1) {
          throw new ProjectForgeProtocolError("projectforge.serviceSchemaVersion \u5FC5\u987B\u4E3A\u6B63\u6574\u6570");
        }
        serviceSchemaVersion = value.serviceSchemaVersion;
      }
      let localPort;
      if (value.localPort !== void 0) {
        if (typeof value.localPort !== "number" || !Number.isInteger(value.localPort) || value.localPort < 1 || value.localPort > 65535) {
          throw new ProjectForgeProtocolError("projectforge.localPort \u5FC5\u987B\u4E3A 1\u201365535 \u7684\u6574\u6570");
        }
        localPort = value.localPort;
      }
      let code;
      if (value.code !== void 0) {
        if (value.code !== "BINARY_NOT_FOUND" && value.code !== "SCHEMA_MISMATCH" && value.code !== "DISABLED") {
          throw new ProjectForgeProtocolError(`projectforge.code \u975E\u6CD5: ${String(value.code)}`);
        }
        code = value.code;
      }
      return {
        available: value.available,
        protocolVersion: value.protocolVersion,
        ...serviceSchemaVersion !== void 0 ? { serviceSchemaVersion } : {},
        binaryFound: value.binaryFound,
        workspaceCount: value.workspaceCount,
        ...localPort !== void 0 ? { localPort } : {},
        ...code !== void 0 ? { code } : {}
      };
    }
    function parseWorkspaceUpsertInput(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("\u5DE5\u4F5C\u533A\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["id", "alias", "path", "enabled", "setActive"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`\u5DE5\u4F5C\u533A\u8BF7\u6C42\u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      const id = value.id === void 0 ? void 0 : requireNonEmptyString(value.id, "id", 128);
      const alias = requireNonEmptyString(value.alias, "alias", 64);
      const wsPath = requireNonEmptyString(value.path, "path", 1024);
      if (value.enabled !== void 0 && typeof value.enabled !== "boolean") {
        throw new ProjectForgeProtocolError("enabled \u5FC5\u987B\u4E3A boolean");
      }
      if (value.setActive !== void 0 && typeof value.setActive !== "boolean") {
        throw new ProjectForgeProtocolError("setActive \u5FC5\u987B\u4E3A boolean");
      }
      return {
        ...id !== void 0 ? { id } : {},
        alias,
        path: wsPath,
        ...value.enabled !== void 0 ? { enabled: value.enabled } : {},
        ...value.setActive !== void 0 ? { setActive: value.setActive } : {}
      };
    }
    function parseProjectForgeInvokeInput(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("ProjectForge \u8C03\u7528\u4F53\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["command", "params", "timeoutMs"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`ProjectForge \u8C03\u7528\u4F53\u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (!isProjectForgeCommand(value.command)) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684 ProjectForge \u547D\u4EE4: ${String(value.command)}`);
      }
      let params = {};
      if (value.params !== void 0) {
        if (!isRecord3(value.params)) {
          throw new ProjectForgeProtocolError("params \u5FC5\u987B\u4E3A\u666E\u901A\u5BF9\u8C61");
        }
        params = { ...value.params };
      }
      const timeoutMs = normalizeProjectForgeTimeout(value.timeoutMs);
      return {
        command: value.command,
        params,
        timeoutMs
      };
    }
    function parseProjectForgeClientRequest(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("pf:request \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set([
        "requestId",
        "protocolVersion",
        "command",
        "actorName",
        "params",
        "timeoutMs"
      ]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`pf:request \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      const requestId = requireNonEmptyString(value.requestId, "requestId", 128);
      if (value.protocolVersion !== exports2.PROJECTFORGE_PROTOCOL_VERSION) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684\u534F\u8BAE\u7248\u672C: ${String(value.protocolVersion)}`);
      }
      if (!isProjectForgeCommand(value.command)) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684\u547D\u4EE4: ${String(value.command)}`);
      }
      const actorName = requireNonEmptyString(value.actorName, "actorName", 100);
      if (!isRecord3(value.params)) {
        throw new ProjectForgeProtocolError("pf:request.params \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const timeoutMs = normalizeProjectForgeTimeout(value.timeoutMs);
      return {
        requestId,
        protocolVersion: exports2.PROJECTFORGE_PROTOCOL_VERSION,
        command: value.command,
        actorName,
        params: value.params,
        timeoutMs
      };
    }
    function parseProjectForgeClientResponse(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("pf:response \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["requestId", "ok", "data", "error", "durationMs"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`pf:response \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      const requestId = requireNonEmptyString(value.requestId, "requestId", 128);
      if (typeof value.ok !== "boolean") {
        throw new ProjectForgeProtocolError("pf:response.ok \u5FC5\u987B\u4E3A boolean");
      }
      if (typeof value.durationMs !== "number" || !Number.isFinite(value.durationMs) || value.durationMs < 0) {
        throw new ProjectForgeProtocolError("pf:response.durationMs \u5FC5\u987B\u4E3A\u975E\u8D1F\u6570\u5B57");
      }
      let parsedError;
      if (value.error !== void 0) {
        if (!isRecord3(value.error)) {
          throw new ProjectForgeProtocolError("pf:response.error \u5FC5\u987B\u4E3A\u5BF9\u8C61");
        }
        const code = requireNonEmptyString(value.error.code, "error.code", 128);
        const message = requireNonEmptyString(value.error.message, "error.message", 2e3);
        let statusCode;
        if (value.error.statusCode !== void 0) {
          if (typeof value.error.statusCode !== "number" || !Number.isInteger(value.error.statusCode) || value.error.statusCode < 400 || value.error.statusCode > 599) {
            throw new ProjectForgeProtocolError("error.statusCode \u5FC5\u987B\u4E3A 400-599 \u7684\u6574\u6570");
          }
          statusCode = value.error.statusCode;
        }
        parsedError = {
          code,
          message,
          ...statusCode !== void 0 ? { statusCode } : {}
        };
      }
      return {
        requestId,
        ok: value.ok,
        ...value.data !== void 0 ? { data: value.data } : {},
        ...parsedError !== void 0 ? { error: parsedError } : {},
        durationMs: value.durationMs
      };
    }
    function parseProjectForgeProjectSummary(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("project summary \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set([
        "projectId",
        "name",
        "workspaceId",
        "workspaceAlias",
        "status",
        "deletedAt",
        "todoDone",
        "todoTotal",
        "hasReport",
        "latestBatchId",
        "latestReason",
        "updatedAt"
      ]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`project summary \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      const projectId = requireNonEmptyString(value.projectId, "projectId", 64);
      const name = requireNonEmptyString(value.name, "name", 256);
      const workspaceId = optionalString(value.workspaceId, "workspaceId", 128);
      const workspaceAlias = optionalString(value.workspaceAlias, "workspaceAlias", 128);
      if (typeof value.status !== "string" || !exports2.PROJECTFORGE_PROJECT_STATUSES.includes(value.status)) {
        throw new ProjectForgeProtocolError(`project.status \u975E\u6CD5: ${String(value.status)}`);
      }
      const deletedAt = optionalString(value.deletedAt, "deletedAt", 64);
      if (typeof value.todoDone !== "number" || !Number.isInteger(value.todoDone) || value.todoDone < 0) {
        throw new ProjectForgeProtocolError("todoDone \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570");
      }
      if (typeof value.todoTotal !== "number" || !Number.isInteger(value.todoTotal) || value.todoTotal < 0) {
        throw new ProjectForgeProtocolError("todoTotal \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570");
      }
      if (typeof value.hasReport !== "boolean") {
        throw new ProjectForgeProtocolError("hasReport \u5FC5\u987B\u4E3A boolean");
      }
      let latestBatchId = null;
      if (value.latestBatchId !== void 0 && value.latestBatchId !== null) {
        if (typeof value.latestBatchId !== "number" || !Number.isInteger(value.latestBatchId) || value.latestBatchId < 0) {
          throw new ProjectForgeProtocolError("latestBatchId \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570\u6216 null");
        }
        latestBatchId = value.latestBatchId;
      }
      const latestReason = optionalString(value.latestReason, "latestReason", 512);
      const updatedAt = requireNonEmptyString(value.updatedAt, "updatedAt", 64);
      return {
        projectId,
        name,
        workspaceId,
        workspaceAlias,
        status: value.status,
        deletedAt,
        todoDone: value.todoDone,
        todoTotal: value.todoTotal,
        hasReport: value.hasReport,
        latestBatchId,
        latestReason,
        updatedAt
      };
    }
    function parseProjectForgeProjectsSync(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("pf:projects-sync \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set([
        "protocolVersion",
        "full",
        "projects",
        "purgedProjectIds"
      ]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`pf:projects-sync \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (value.protocolVersion !== exports2.PROJECTFORGE_PROTOCOL_VERSION) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684\u540C\u6B65\u534F\u8BAE\u7248\u672C: ${String(value.protocolVersion)}`);
      }
      if (typeof value.full !== "boolean") {
        throw new ProjectForgeProtocolError("pf:projects-sync.full \u5FC5\u987B\u4E3A boolean");
      }
      if (!Array.isArray(value.projects) || value.projects.length > exports2.PROJECTFORGE_MAX_SYNC_PROJECTS) {
        throw new ProjectForgeProtocolError(`pf:projects-sync.projects \u5FC5\u987B\u4E3A\u957F\u5EA6 <= ${exports2.PROJECTFORGE_MAX_SYNC_PROJECTS} \u7684\u6570\u7EC4`);
      }
      const projects = value.projects.map(parseProjectForgeProjectSummary);
      let purgedProjectIds;
      if (value.purgedProjectIds !== void 0) {
        if (!Array.isArray(value.purgedProjectIds) || value.purgedProjectIds.length > exports2.PROJECTFORGE_MAX_SYNC_PROJECTS) {
          throw new ProjectForgeProtocolError("purgedProjectIds \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32\u6570\u7EC4");
        }
        purgedProjectIds = value.purgedProjectIds.map((id, i) => requireNonEmptyString(id, `purgedProjectIds[${i}]`, 64));
      }
      return {
        protocolVersion: exports2.PROJECTFORGE_PROTOCOL_VERSION,
        full: value.full,
        projects,
        ...purgedProjectIds !== void 0 ? { purgedProjectIds } : {}
      };
    }
    function validateProjectForgeLocalToken(raw) {
      if (typeof raw !== "string") {
        throw new ProjectForgeProtocolError("token \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
      }
      const trimmed = raw.trim();
      if (trimmed.length < exports2.PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH || trimmed.length > exports2.PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH) {
        throw new ProjectForgeProtocolError(`token \u957F\u5EA6\u5FC5\u987B\u5728 ${exports2.PROJECTFORGE_LOCAL_TOKEN_MIN_LENGTH} \u5230 ${exports2.PROJECTFORGE_LOCAL_TOKEN_MAX_LENGTH} \u4E2A\u5B57\u7B26\u4E4B\u95F4`);
      }
      if (/\s/.test(trimmed)) {
        throw new ProjectForgeProtocolError("token \u4E0D\u5F97\u5305\u542B\u7A7A\u767D\u6216\u63A7\u5236\u5B57\u7B26");
      }
      for (let i = 0; i < trimmed.length; i += 1) {
        const code = trimmed.charCodeAt(i);
        if (code <= 31 || code === 127) {
          throw new ProjectForgeProtocolError("token \u4E0D\u5F97\u5305\u542B\u7A7A\u767D\u6216\u63A7\u5236\u5B57\u7B26");
        }
      }
      return trimmed;
    }
    function parseProjectForgeLocalAuthSyncPayload(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("pf:local-auth-sync \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["version", "token", "updatedAt"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`pf:local-auth-sync \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (typeof value.version !== "number" || !Number.isInteger(value.version) || value.version < 1) {
        throw new ProjectForgeProtocolError("pf:local-auth-sync.version \u5FC5\u987B\u4E3A\u6B63\u6574\u6570");
      }
      const token = validateProjectForgeLocalToken(value.token);
      const updatedAt = requireNonEmptyString(value.updatedAt, "updatedAt", 64);
      return { version: value.version, token, updatedAt };
    }
    function parseProjectForgeLocalAuthSetInput(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["token"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`\u8BF7\u6C42\u4F53\u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      return { token: validateProjectForgeLocalToken(value.token) };
    }
    function parseProjectForgeLocalEndpointPointer(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("local-endpoint \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set([
        "version",
        "pid",
        "clientId",
        "host",
        "port",
        "protocolVersion",
        "updatedAt"
      ]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`local-endpoint \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (value.version !== exports2.PROJECTFORGE_LOCAL_ENDPOINT_VERSION) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684 local-endpoint \u7248\u672C: ${String(value.version)}`);
      }
      if (typeof value.pid !== "number" || !Number.isInteger(value.pid) || value.pid < 1) {
        throw new ProjectForgeProtocolError("local-endpoint.pid \u5FC5\u987B\u4E3A\u6B63\u6574\u6570");
      }
      const clientId = requireNonEmptyString(value.clientId, "clientId", 128);
      if (value.host !== "127.0.0.1") {
        throw new ProjectForgeProtocolError("local-endpoint.host \u5FC5\u987B\u4E3A 127.0.0.1");
      }
      if (typeof value.port !== "number" || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535) {
        throw new ProjectForgeProtocolError("local-endpoint.port \u5FC5\u987B\u4E3A 1\u201365535 \u7684\u6574\u6570");
      }
      if (value.protocolVersion !== exports2.PROJECTFORGE_PROTOCOL_VERSION) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684\u534F\u8BAE\u7248\u672C: ${String(value.protocolVersion)}`);
      }
      const updatedAt = requireNonEmptyString(value.updatedAt, "updatedAt", 64);
      return {
        version: exports2.PROJECTFORGE_LOCAL_ENDPOINT_VERSION,
        pid: value.pid,
        clientId,
        host: "127.0.0.1",
        port: value.port,
        protocolVersion: exports2.PROJECTFORGE_PROTOCOL_VERSION,
        updatedAt
      };
    }
    function parseProjectForgeLocalInvokeRequest(value) {
      if (!isRecord3(value)) {
        throw new ProjectForgeProtocolError("local invoke \u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const allowed = /* @__PURE__ */ new Set(["command", "params", "actorName"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
          throw new ProjectForgeProtocolError(`local invoke \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (!isProjectForgeCommand(value.command)) {
        throw new ProjectForgeProtocolError(`\u4E0D\u652F\u6301\u7684 ProjectForge \u547D\u4EE4: ${String(value.command)}`);
      }
      let params = {};
      if (value.params !== void 0) {
        if (!isRecord3(value.params)) {
          throw new ProjectForgeProtocolError("params \u5FC5\u987B\u4E3A\u666E\u901A\u5BF9\u8C61");
        }
        params = { ...value.params };
      }
      const actorName = optionalString(value.actorName, "actorName", 128) ?? "local-operator";
      return {
        command: value.command,
        params,
        actorName
      };
    }
  }
});

// ../shared/dist/machine-register.js
var require_machine_register = __commonJS({
  "../shared/dist/machine-register.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.ClientInstallationComplianceReason = exports2.PrivilegedCapabilityMode = exports2.MachineInstallationMode = void 0;
    exports2.parseRemoteDevCapabilityStatus = parseRemoteDevCapabilityStatus;
    exports2.parseAcpCapabilityStatus = parseAcpCapabilityStatus;
    exports2.parseMachineInstallation = parseMachineInstallation;
    exports2.parsePrivilegedCapabilityStatus = parsePrivilegedCapabilityStatus;
    exports2.getClientInstallationCompliance = getClientInstallationCompliance;
    exports2.parseMachineFingerprint = parseMachineFingerprint;
    exports2.parseMachineRegister = parseMachineRegister;
    var frp_runtime_js_1 = require_frp_runtime();
    var release_target_js_1 = require_release_target();
    var update_js_1 = require_update();
    var git_ssh_js_1 = require_git_ssh();
    var tailnet_js_1 = require_tailnet();
    var projectforge_js_1 = require_projectforge();
    var MAX_CLIENT_ID = 128;
    var MAX_HOSTNAME = 256;
    var MAX_OS = 64;
    var MAX_CPU_MODEL = 128;
    var MAX_CLIENT_VERSION = 64;
    var MAX_CAPABILITY = 64;
    var MAX_CAPABILITIES = 100;
    var MAX_TOTAL_MEM_MB = 1e7;
    var MAX_RUN_AS_USER = 256;
    var MACHINE_FINGERPRINT_RE = /^[a-f0-9]{64}$/;
    exports2.MachineInstallationMode = {
      SYSTEMD_ROOT_EQUIVALENT: "systemd-root-equivalent",
      /** ADR-0065：iStoreOS/AX 等 procd 发行版，由 /etc/init.d 启动，进程本身就是 root。 */
      PROCD_ROOT: "procd-root",
      WINDOWS_SYSTEM_TASK: "windows-system-task",
      LEGACY_PM2: "legacy-pm2"
    };
    exports2.PrivilegedCapabilityMode = {
      SUDO_ALL: "sudo-all",
      WINDOWS_SYSTEM: "windows-system",
      /** ADR-0065：服务本身就以 root 运行，不需要 sudo 提权。 */
      DIRECT_ROOT: "direct-root",
      UNAVAILABLE: "unavailable"
    };
    var RETIRED_DETAIL_KEYS = /* @__PURE__ */ new Set(["pi", "p2pTunnel"]);
    function parseRemoteDevCapabilityStatus(value) {
      if (!isRecord3(value))
        throw new Error("remoteDev \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      const allowed = /* @__PURE__ */ new Set(["available", "protocolVersion", "code"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key))
          throw new Error(`remoteDev \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
      }
      if (typeof value.available !== "boolean") {
        throw new Error("remoteDev.available \u5FC5\u987B\u4E3A boolean");
      }
      if (value.protocolVersion !== void 0 && (!Number.isInteger(value.protocolVersion) || value.protocolVersion < 1)) {
        throw new Error("remoteDev.protocolVersion \u5FC5\u987B\u4E3A\u6B63\u6574\u6570");
      }
      if (value.code !== void 0 && typeof value.code !== "string") {
        throw new Error("remoteDev.code \u5FC5\u987B\u4E3A string");
      }
      return {
        available: value.available,
        ...value.protocolVersion !== void 0 ? { protocolVersion: value.protocolVersion } : {},
        ...value.code !== void 0 ? { code: value.code } : {}
      };
    }
    function parseAcpCapabilityStatus(value) {
      if (!isRecord3(value))
        throw new Error("acp \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      const allowed = /* @__PURE__ */ new Set(["available", "protocolVersion", "code"]);
      for (const key of Object.keys(value)) {
        if (!allowed.has(key))
          throw new Error(`acp \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
      }
      if (typeof value.available !== "boolean") {
        throw new Error("acp.available \u5FC5\u987B\u4E3A boolean");
      }
      if (value.protocolVersion !== void 0 && (!Number.isInteger(value.protocolVersion) || value.protocolVersion < 1)) {
        throw new Error("acp.protocolVersion \u5FC5\u987B\u4E3A\u6B63\u6574\u6570");
      }
      if (value.code !== void 0 && typeof value.code !== "string") {
        throw new Error("acp.code \u5FC5\u987B\u4E3A string");
      }
      return {
        available: value.available,
        ...value.protocolVersion !== void 0 ? { protocolVersion: value.protocolVersion } : {},
        ...value.code !== void 0 ? { code: value.code } : {}
      };
    }
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function requireString(value, field, maxLength) {
      if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
        throw new Error(`${field} \u5FC5\u987B\u4E3A\u957F\u5EA6 1-${maxLength} \u7684\u5B57\u7B26\u4E32`);
      }
      return value;
    }
    function parseMachineInstallation(value) {
      if (!isRecord3(value) || Object.keys(value).length !== 1) {
        throw new Error("installation \u5FC5\u987B\u4E3A\u4EC5\u542B mode \u7684\u5BF9\u8C61");
      }
      const valid = [
        exports2.MachineInstallationMode.SYSTEMD_ROOT_EQUIVALENT,
        exports2.MachineInstallationMode.WINDOWS_SYSTEM_TASK,
        exports2.MachineInstallationMode.PROCD_ROOT,
        exports2.MachineInstallationMode.LEGACY_PM2
      ];
      if (!valid.includes(value.mode)) {
        throw new Error(`installation.mode \u5FC5\u987B\u4E3A ${valid.join(" \u6216 ")}`);
      }
      return { mode: value.mode };
    }
    function parsePrivilegedCapabilityStatus(value) {
      if (!isRecord3(value) || Object.keys(value).length !== 4) {
        throw new Error("privileged \u5FC5\u987B\u4E14\u53EA\u80FD\u5305\u542B available/mode/nonInteractive/runAsUser");
      }
      const { available, mode, nonInteractive, runAsUser } = value;
      if (typeof available !== "boolean" || typeof nonInteractive !== "boolean") {
        throw new Error("privileged.available \u4E0E privileged.nonInteractive \u5FC5\u987B\u4E3A boolean");
      }
      if (mode !== exports2.PrivilegedCapabilityMode.SUDO_ALL && mode !== exports2.PrivilegedCapabilityMode.WINDOWS_SYSTEM && mode !== exports2.PrivilegedCapabilityMode.DIRECT_ROOT && mode !== exports2.PrivilegedCapabilityMode.UNAVAILABLE) {
        throw new Error("privileged.mode \u5FC5\u987B\u4E3A sudo-all\u3001direct-root\u3001windows-system \u6216 unavailable");
      }
      const user = requireString(runAsUser, "privileged.runAsUser", MAX_RUN_AS_USER);
      if ((mode === exports2.PrivilegedCapabilityMode.SUDO_ALL || mode === exports2.PrivilegedCapabilityMode.DIRECT_ROOT || mode === exports2.PrivilegedCapabilityMode.WINDOWS_SYSTEM) && (available !== true || nonInteractive !== true)) {
        throw new Error(`privileged.mode=${mode} \u5FC5\u987B available=true \u4E14 nonInteractive=true`);
      }
      if (mode === exports2.PrivilegedCapabilityMode.DIRECT_ROOT && user !== "root") {
        throw new Error("privileged.mode=direct-root \u5FC5\u987B runAsUser=root");
      }
      if (mode === exports2.PrivilegedCapabilityMode.UNAVAILABLE && nonInteractive !== false) {
        throw new Error("privileged.mode=unavailable \u5FC5\u987B nonInteractive=false");
      }
      return { available, mode, nonInteractive, runAsUser: user };
    }
    exports2.ClientInstallationComplianceReason = {
      /** 显式上报旧 PM2 安装模式 */
      LEGACY_PM2: "legacy-pm2",
      /** 安装模式未报告（旧 Client 缺字段） */
      INSTALLATION_UNREPORTED: "installation-unreported",
      /** 特权模式/可用性不满足系统级要求，或未报告 */
      PRIVILEGE_NONCOMPLIANT: "privilege-noncompliant",
      /** 安装模式与操作系统不匹配 */
      PLATFORM_MODE_MISMATCH: "platform-mode-mismatch",
      /** 不支持的操作系统 */
      PLATFORM_UNSUPPORTED: "platform-unsupported"
    };
    function getClientInstallationCompliance(client) {
      const mode = client.installation?.mode;
      if (mode === void 0) {
        return { compliant: false, reason: exports2.ClientInstallationComplianceReason.INSTALLATION_UNREPORTED };
      }
      if (mode === exports2.MachineInstallationMode.LEGACY_PM2) {
        return { compliant: false, reason: exports2.ClientInstallationComplianceReason.LEGACY_PM2 };
      }
      const isWin = client.os.startsWith("win32");
      const isLinux = client.os.startsWith("linux");
      if (!isWin && !isLinux) {
        return { compliant: false, reason: exports2.ClientInstallationComplianceReason.PLATFORM_UNSUPPORTED };
      }
      const modeMatches = isWin ? mode === exports2.MachineInstallationMode.WINDOWS_SYSTEM_TASK : mode === exports2.MachineInstallationMode.SYSTEMD_ROOT_EQUIVALENT || mode === exports2.MachineInstallationMode.PROCD_ROOT;
      if (!modeMatches) {
        return { compliant: false, reason: exports2.ClientInstallationComplianceReason.PLATFORM_MODE_MISMATCH };
      }
      if (client.releasePlatform === "linux-x64-musl" && (!isLinux || mode !== exports2.MachineInstallationMode.PROCD_ROOT)) {
        return { compliant: false, reason: exports2.ClientInstallationComplianceReason.PLATFORM_MODE_MISMATCH };
      }
      const privileged = client.capabilityDetails?.privileged;
      const expectedPrivilege = isWin ? exports2.PrivilegedCapabilityMode.WINDOWS_SYSTEM : mode === exports2.MachineInstallationMode.PROCD_ROOT ? exports2.PrivilegedCapabilityMode.DIRECT_ROOT : exports2.PrivilegedCapabilityMode.SUDO_ALL;
      if (privileged === void 0 || privileged.mode !== expectedPrivilege || privileged.available !== true || privileged.nonInteractive !== true) {
        return { compliant: false, reason: exports2.ClientInstallationComplianceReason.PRIVILEGE_NONCOMPLIANT };
      }
      return { compliant: true, reason: null };
    }
    function parseMachineFingerprint(value) {
      if (typeof value !== "string" || !MACHINE_FINGERPRINT_RE.test(value)) {
        throw new Error("machineFingerprint \u5FC5\u987B\u4E3A 64 \u4F4D\u5C0F\u5199\u5341\u516D\u8FDB\u5236 SHA-256");
      }
      return value;
    }
    function parseMachineRegister(value) {
      if (!isRecord3(value))
        throw new Error("register \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      const clientId = requireString(value.clientId, "clientId", MAX_CLIENT_ID);
      const hostname = requireString(value.hostname, "hostname", MAX_HOSTNAME);
      const os = requireString(value.os, "os", MAX_OS);
      const cpuModel = requireString(value.cpuModel, "cpuModel", MAX_CPU_MODEL);
      const clientVersion = requireString(value.clientVersion, "clientVersion", MAX_CLIENT_VERSION);
      const totalMemMB = value.totalMemMB;
      if (typeof totalMemMB !== "number" || !Number.isFinite(totalMemMB) || totalMemMB <= 0 || totalMemMB > MAX_TOTAL_MEM_MB) {
        throw new Error("totalMemMB \u5FC5\u987B\u4E3A 0-10000000 \u7684\u6709\u9650\u6570\u5B57");
      }
      if (!Array.isArray(value.capabilities) || value.capabilities.length > MAX_CAPABILITIES) {
        throw new Error(`capabilities \u5FC5\u987B\u4E3A\u957F\u5EA6 0-${MAX_CAPABILITIES} \u7684\u5B57\u7B26\u4E32\u6570\u7EC4`);
      }
      const capabilities = value.capabilities.map((cap) => requireString(cap, "capabilities[]", MAX_CAPABILITY));
      const result = {
        clientId,
        hostname,
        os,
        cpuModel,
        totalMemMB,
        clientVersion,
        capabilities
      };
      if (value.capabilityDetails !== void 0) {
        const details = value.capabilityDetails;
        if (!isRecord3(details))
          throw new Error("capabilityDetails \u5FC5\u987B\u4E3A\u5BF9\u8C61");
        const known = [
          "terminal",
          "frp",
          "privileged",
          "gitSsh",
          "acp",
          "remoteDev",
          "tailnet",
          "projectforge"
        ];
        for (const key of Object.keys(details)) {
          if (RETIRED_DETAIL_KEYS.has(key))
            continue;
          if (!known.includes(key)) {
            throw new Error(`capabilityDetails \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
          }
        }
        const parsedDetails = {};
        if (details.terminal !== void 0) {
          parsedDetails.terminal = details.terminal;
        }
        if (details.frp !== void 0) {
          parsedDetails.frp = (0, frp_runtime_js_1.parseFrpCapabilityStatus)(details.frp);
        }
        if (details.privileged !== void 0) {
          parsedDetails.privileged = parsePrivilegedCapabilityStatus(details.privileged);
        }
        if (details.gitSsh !== void 0) {
          parsedDetails.gitSsh = (0, git_ssh_js_1.parseGitSshCapability)(details.gitSsh);
        }
        if (details.acp !== void 0) {
          parsedDetails.acp = parseAcpCapabilityStatus(details.acp);
        }
        if (details.remoteDev !== void 0) {
          parsedDetails.remoteDev = parseRemoteDevCapabilityStatus(details.remoteDev);
        }
        if (details.tailnet !== void 0) {
          parsedDetails.tailnet = (0, tailnet_js_1.parseTailnetCapability)(details.tailnet);
        }
        if (details.projectforge !== void 0) {
          parsedDetails.projectforge = (0, projectforge_js_1.parseProjectForgeCapabilityStatus)(details.projectforge);
        }
        result.capabilityDetails = parsedDetails;
      }
      if (value.releasePlatform !== void 0) {
        result.releasePlatform = (0, release_target_js_1.parseReleasePlatform)(value.releasePlatform);
      }
      if (value.launcherFeatures !== void 0) {
        result.launcherFeatures = (0, update_js_1.parseLauncherFeatures)(value.launcherFeatures);
      }
      if (value.launcherVersion !== void 0) {
        result.launcherVersion = (0, update_js_1.parseLauncherVersion)(value.launcherVersion);
      }
      if (value.installation !== void 0) {
        result.installation = parseMachineInstallation(value.installation);
      }
      if (value.machineFingerprint !== void 0) {
        result.machineFingerprint = parseMachineFingerprint(value.machineFingerprint);
      }
      if (value.tailnet !== void 0) {
        result.tailnet = (0, tailnet_js_1.parseTailnetSnapshot)(value.tailnet);
      }
      if (value.remoteDevSessions !== void 0) {
        result.remoteDevSessions = parseRemoteDevSessionReports(value.remoteDevSessions);
      }
      return result;
    }
    var MAX_REMOTE_DEV_SESSION_REPORTS = 64;
    function parseRemoteDevSessionReports(value) {
      if (!Array.isArray(value)) {
        throw new Error("remoteDevSessions \u5FC5\u987B\u4E3A\u6570\u7EC4");
      }
      if (value.length > MAX_REMOTE_DEV_SESSION_REPORTS) {
        throw new Error(`remoteDevSessions \u8D85\u8FC7 ${MAX_REMOTE_DEV_SESSION_REPORTS} \u9879`);
      }
      return value.map((item, index) => {
        if (!isRecord3(item)) {
          throw new Error(`remoteDevSessions[${index}] \u5FC5\u987B\u4E3A\u5BF9\u8C61`);
        }
        for (const key of Object.keys(item)) {
          if (key !== "sessionId" && key !== "generationId") {
            throw new Error(`remoteDevSessions[${index}] \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
          }
        }
        return {
          sessionId: requireString(item.sessionId, `remoteDevSessions[${index}].sessionId`, 128),
          generationId: requireString(item.generationId, `remoteDevSessions[${index}].generationId`, 128)
        };
      });
    }
  }
});

// ../shared/dist/files.js
var require_files = __commonJS({
  "../shared/dist/files.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.FILE_PATH_MAX_LENGTH = exports2.FILE_PREVIEW_MAX_BYTES = exports2.FILE_RANGE_MAX_BYTES = exports2.FILE_TEXT_MAX_BYTES = void 0;
    exports2.parseFileJobPayload = parseFileJobPayload;
    exports2.FILE_TEXT_MAX_BYTES = 2 * 1024 * 1024;
    exports2.FILE_RANGE_MAX_BYTES = 512 * 1024;
    exports2.FILE_PREVIEW_MAX_BYTES = 50 * 1024 * 1024;
    exports2.FILE_PATH_MAX_LENGTH = 4096;
    var textEncoder = new TextEncoder();
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function assertAllowedKeys(obj, allowed, type) {
      const set = new Set(allowed);
      for (const key of Object.keys(obj)) {
        if (!set.has(key)) {
          throw new Error(`${type} payload contains unknown field "${key}"`);
        }
      }
    }
    function requirePathString(value, field) {
      if (typeof value !== "string" || value.length === 0 || value.length > exports2.FILE_PATH_MAX_LENGTH || value.includes("\0")) {
        throw new Error(`${field} must be a valid non-empty path string`);
      }
      return value;
    }
    function requireBoolean(value, field) {
      if (typeof value !== "boolean") {
        throw new Error(`${field} must be a boolean`);
      }
      return value;
    }
    function validateFileRefObject(value, field) {
      if (!isPlainObject(value)) {
        throw new Error(`${field} must be an object`);
      }
      if (typeof value.id !== "string" || value.id.length === 0) {
        throw new Error(`${field}.id must be a non-empty string`);
      }
      if (typeof value.key !== "string") {
        throw new Error(`${field}.key must be a string`);
      }
      if (typeof value.url !== "string") {
        throw new Error(`${field}.url must be a string`);
      }
      if (value.method !== "GET" && value.method !== "PUT") {
        throw new Error(`${field}.method must be GET or PUT`);
      }
      if (typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) {
        throw new Error(`${field}.expiresAt must be a finite number`);
      }
      if (value.direct !== void 0 && typeof value.direct !== "boolean") {
        throw new Error(`${field}.direct must be a boolean`);
      }
      return value;
    }
    function parseFileJobPayload(type, raw, stage = "request") {
      if (!isPlainObject(raw)) {
        throw new Error(`${type} payload must be an object`);
      }
      switch (type) {
        case "file.roots": {
          assertAllowedKeys(raw, [], type);
          return {};
        }
        case "file.list":
        case "file.stat":
        case "file.mkdir": {
          assertAllowedKeys(raw, ["rootDir", "path"], type);
          return {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            path: requirePathString(raw.path, "path")
          };
        }
        case "file.readText": {
          assertAllowedKeys(raw, ["rootDir", "path", "maxBytes"], type);
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            path: requirePathString(raw.path, "path")
          };
          if (raw.maxBytes !== void 0) {
            if (typeof raw.maxBytes !== "number" || !Number.isInteger(raw.maxBytes) || raw.maxBytes < 1 || raw.maxBytes > exports2.FILE_TEXT_MAX_BYTES) {
              throw new Error(`maxBytes must be an integer between 1 and ${exports2.FILE_TEXT_MAX_BYTES}`);
            }
            normalized.maxBytes = raw.maxBytes;
          }
          return normalized;
        }
        case "file.readRange": {
          assertAllowedKeys(raw, ["rootDir", "path", "offset", "length", "fromEnd"], type);
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            path: requirePathString(raw.path, "path")
          };
          if (raw.offset !== void 0) {
            if (typeof raw.offset !== "number" || !Number.isInteger(raw.offset) || raw.offset < 0) {
              throw new Error("offset must be a non-negative integer");
            }
            normalized.offset = raw.offset;
          }
          if (raw.length !== void 0) {
            if (typeof raw.length !== "number" || !Number.isInteger(raw.length) || raw.length < 1 || raw.length > exports2.FILE_RANGE_MAX_BYTES) {
              throw new Error(`length must be an integer between 1 and ${exports2.FILE_RANGE_MAX_BYTES}`);
            }
            normalized.length = raw.length;
          }
          if (raw.fromEnd !== void 0) {
            normalized.fromEnd = requireBoolean(raw.fromEnd, "fromEnd");
          }
          return normalized;
        }
        case "file.writeText": {
          assertAllowedKeys(raw, [
            "rootDir",
            "path",
            "content",
            "expectedMtimeMs",
            "force",
            "createOnly"
          ], type);
          if (typeof raw.content !== "string") {
            throw new Error("content must be a string");
          }
          const byteLength = textEncoder.encode(raw.content).byteLength;
          if (byteLength > exports2.FILE_TEXT_MAX_BYTES) {
            throw new Error(`content exceeds maximum allowed size (${exports2.FILE_TEXT_MAX_BYTES} bytes)`);
          }
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            path: requirePathString(raw.path, "path"),
            content: raw.content
          };
          if (raw.expectedMtimeMs !== void 0) {
            if (typeof raw.expectedMtimeMs !== "number" || !Number.isFinite(raw.expectedMtimeMs) || raw.expectedMtimeMs < 0) {
              throw new Error("expectedMtimeMs must be a non-negative number");
            }
            normalized.expectedMtimeMs = raw.expectedMtimeMs;
          }
          if (raw.force !== void 0) {
            normalized.force = requireBoolean(raw.force, "force");
          }
          if (raw.createOnly !== void 0) {
            normalized.createOnly = requireBoolean(raw.createOnly, "createOnly");
          }
          return normalized;
        }
        case "file.delete": {
          assertAllowedKeys(raw, ["rootDir", "path", "recursive"], type);
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            path: requirePathString(raw.path, "path")
          };
          if (raw.recursive !== void 0) {
            normalized.recursive = requireBoolean(raw.recursive, "recursive");
          }
          return normalized;
        }
        case "file.move": {
          assertAllowedKeys(raw, ["rootDir", "source", "destination", "overwrite"], type);
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            source: requirePathString(raw.source, "source"),
            destination: requirePathString(raw.destination, "destination")
          };
          if (raw.overwrite !== void 0) {
            normalized.overwrite = requireBoolean(raw.overwrite, "overwrite");
          }
          return normalized;
        }
        case "file.export": {
          const allowed = stage === "dispatch" ? ["rootDir", "path", "purpose", "uploadRef"] : ["rootDir", "path", "purpose"];
          assertAllowedKeys(raw, allowed, type);
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            path: requirePathString(raw.path, "path")
          };
          if (raw.purpose !== void 0) {
            if (raw.purpose !== "download" && raw.purpose !== "preview") {
              throw new Error("purpose must be download or preview");
            }
            normalized.purpose = raw.purpose;
          }
          if (stage === "dispatch") {
            normalized.uploadRef = validateFileRefObject(raw.uploadRef, "uploadRef");
          }
          return normalized;
        }
        case "file.import": {
          const allowed = stage === "dispatch" ? [
            "rootDir",
            "targetPath",
            "fileId",
            "overwrite",
            "downloadRef",
            "size",
            "storageKind"
          ] : ["rootDir", "targetPath", "fileId", "overwrite"];
          assertAllowedKeys(raw, allowed, type);
          const normalized = {
            rootDir: requirePathString(raw.rootDir, "rootDir"),
            targetPath: requirePathString(raw.targetPath, "targetPath")
          };
          if (stage === "request") {
            normalized.fileId = requirePathString(raw.fileId, "fileId");
          } else if (raw.fileId !== void 0) {
            normalized.fileId = requirePathString(raw.fileId, "fileId");
          }
          if (raw.overwrite !== void 0) {
            normalized.overwrite = requireBoolean(raw.overwrite, "overwrite");
          }
          if (stage === "dispatch") {
            normalized.downloadRef = validateFileRefObject(raw.downloadRef, "downloadRef");
            if (typeof raw.size !== "number" || !Number.isInteger(raw.size) || raw.size < 0) {
              throw new Error("size must be a non-negative integer");
            }
            normalized.size = raw.size;
            if (raw.storageKind !== void 0) {
              if (typeof raw.storageKind !== "string") {
                throw new Error("storageKind must be a string");
              }
              normalized.storageKind = raw.storageKind;
            }
          }
          return normalized;
        }
        default:
          throw new Error(`Unknown file job type: ${type}`);
      }
    }
  }
});

// ../shared/dist/feature.js
var require_feature = __commonJS({
  "../shared/dist/feature.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.FEATURE_ERROR_CODES = exports2.FeatureProtocolError = exports2.FEATURE_VERIFICATION_SOURCES = exports2.FEATURE_STALE_AFTER_DAYS = exports2.FEATURE_STATUSES = exports2.FEATURE_SCOPES = void 0;
    exports2.parseFeatureInvocation = parseFeatureInvocation;
    exports2.parseFeatureInputs = parseFeatureInputs;
    exports2.parseFeatureVerificationReport = parseFeatureVerificationReport;
    exports2.parseFeatureCreateInput = parseFeatureCreateInput;
    exports2.parseFeatureUpdateInput = parseFeatureUpdateInput;
    exports2.parseFeatureContract = parseFeatureContract;
    exports2.getFeatureFreshness = getFeatureFreshness;
    exports2.FEATURE_SCOPES = ["generic", "machine"];
    exports2.FEATURE_STATUSES = ["draft", "active", "retired"];
    exports2.FEATURE_STALE_AFTER_DAYS = 14;
    exports2.FEATURE_VERIFICATION_SOURCES = ["cli", "agent", "api"];
    var DAY_MS = 864e5;
    var DEFAULT_TIMEOUT_SECONDS = 60;
    var MAX_TIMEOUT_SECONDS = 3600;
    var MAX_CLIENT_ID = 128;
    var MAX_SLUG = 63;
    var MAX_NAME = 120;
    var MAX_SUMMARY = 500;
    var MAX_COMMAND = 4e3;
    var MAX_URL = 2048;
    var MAX_OUTPUT = 2e3;
    var MAX_NOTES = 8e3;
    var MAX_EVIDENCE = 2e3;
    var MAX_INPUTS = 20;
    var MAX_INPUT_DESCRIPTION = 200;
    var MAX_EXAMPLE = 200;
    var MAX_OPTIONS = 20;
    var MAX_OPTION_LENGTH = 120;
    var SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
    var INPUT_NAME_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
    var FeatureProtocolError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "FeatureProtocolError";
      }
    };
    exports2.FeatureProtocolError = FeatureProtocolError;
    exports2.FEATURE_ERROR_CODES = [
      "FEATURE_NOT_FOUND",
      "FEATURE_SLUG_TAKEN",
      "INVALID_FEATURE_INPUT",
      "INVALID_FEATURE_STATUS_TRANSITION",
      "FEATURE_CLIENT_UNKNOWN"
    ];
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function rejectUnknown(value, allowed, field) {
      for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
          throw new FeatureProtocolError(`${field} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function hasControlCharacters(value) {
      for (const char of value) {
        const code = char.codePointAt(0) ?? 0;
        if (code <= 8 || code === 11 || code === 12 || code >= 14 && code <= 31 || code === 127) {
          return true;
        }
      }
      return false;
    }
    function parseText(value, field, maxLength, allowEmpty = false) {
      if (typeof value !== "string") {
        throw new FeatureProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
      }
      const trimmed = value.trim();
      if (!allowEmpty && trimmed.length === 0) {
        throw new FeatureProtocolError(`${field} \u4E0D\u80FD\u4E3A\u7A7A`);
      }
      if (trimmed.length > maxLength) {
        throw new FeatureProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLength} \u5B57\u7B26`);
      }
      if (hasControlCharacters(trimmed)) {
        throw new FeatureProtocolError(`${field} \u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseTimeout(value) {
      if (value === void 0)
        return DEFAULT_TIMEOUT_SECONDS;
      if (!Number.isInteger(value) || value < 1 || value > MAX_TIMEOUT_SECONDS) {
        throw new FeatureProtocolError(`timeoutSeconds \u5FC5\u987B\u662F 1-${MAX_TIMEOUT_SECONDS} \u7684\u6574\u6570`);
      }
      return value;
    }
    function parseUrl(value, field) {
      const url = parseText(value, field, MAX_URL);
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        throw new FeatureProtocolError(`${field} \u4E0D\u662F\u5408\u6CD5 URL`);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new FeatureProtocolError(`${field} \u53EA\u652F\u6301 http/https`);
      }
      if (parsed.username !== "" || parsed.password !== "") {
        throw new FeatureProtocolError(`${field} \u4E0D\u5F97\u5305\u542B userinfo\uFF08user:pass@\uFF09`);
      }
      return url;
    }
    function parseFeatureInvocation(value, field = "invoke") {
      if (!isRecord3(value)) {
        throw new FeatureProtocolError(`${field} \u5FC5\u987B\u4E3A\u5BF9\u8C61`);
      }
      if (value.kind === "command") {
        rejectUnknown(value, ["kind", "command", "timeoutSeconds"], field);
        return {
          kind: "command",
          command: parseText(value.command, `${field}.command`, MAX_COMMAND),
          timeoutSeconds: parseTimeout(value.timeoutSeconds)
        };
      }
      if (value.kind === "http") {
        rejectUnknown(value, ["kind", "method", "url", "timeoutSeconds"], field);
        if (value.method !== "GET" && value.method !== "POST") {
          throw new FeatureProtocolError(`${field}.method \u5FC5\u987B\u662F GET \u6216 POST`);
        }
        return {
          kind: "http",
          method: value.method,
          url: parseUrl(value.url, `${field}.url`),
          timeoutSeconds: parseTimeout(value.timeoutSeconds)
        };
      }
      throw new FeatureProtocolError(`${field}.kind \u5FC5\u987B\u662F command \u6216 http`);
    }
    function parseOptionalText(value, field, maxLength) {
      return value === void 0 ? void 0 : parseText(value, field, maxLength);
    }
    function parseFeatureInputs(value) {
      if (value === void 0)
        return [];
      if (!Array.isArray(value)) {
        throw new FeatureProtocolError("inputs \u5FC5\u987B\u4E3A\u6570\u7EC4");
      }
      if (value.length > MAX_INPUTS) {
        throw new FeatureProtocolError(`inputs \u6700\u591A ${MAX_INPUTS} \u9879`);
      }
      const seen = /* @__PURE__ */ new Set();
      return value.map((raw, index) => {
        const field = `inputs[${index}]`;
        if (!isRecord3(raw)) {
          throw new FeatureProtocolError(`${field} \u5FC5\u987B\u4E3A\u5BF9\u8C61`);
        }
        rejectUnknown(raw, ["name", "type", "required", "description", "example", "options"], field);
        const name = typeof raw.name === "string" ? raw.name : "";
        if (!INPUT_NAME_PATTERN.test(name)) {
          throw new FeatureProtocolError(`${field}.name \u683C\u5F0F\u65E0\u6548`);
        }
        if (seen.has(name)) {
          throw new FeatureProtocolError(`inputs \u542B\u91CD\u590D name: ${name}`);
        }
        seen.add(name);
        const type = raw.type;
        if (type !== "string" && type !== "number" && type !== "boolean" && type !== "enum" && type !== "path") {
          throw new FeatureProtocolError(`${field}.type \u5FC5\u987B\u662F string/number/boolean/enum/path`);
        }
        if (typeof raw.required !== "boolean") {
          throw new FeatureProtocolError(`${field}.required \u5FC5\u987B\u4E3A boolean`);
        }
        const param = {
          name,
          type,
          required: raw.required,
          description: parseText(raw.description, `${field}.description`, MAX_INPUT_DESCRIPTION)
        };
        const example = parseOptionalText(raw.example, `${field}.example`, MAX_EXAMPLE);
        if (example !== void 0)
          param.example = example;
        let options;
        if (raw.options !== void 0) {
          if (type !== "enum") {
            throw new FeatureProtocolError(`${field}.options \u4EC5 enum \u53EF\u7528`);
          }
          if (!Array.isArray(raw.options) || raw.options.length === 0 || raw.options.length > MAX_OPTIONS) {
            throw new FeatureProtocolError(`${field}.options \u5FC5\u987B\u4E3A 1-${MAX_OPTIONS} \u9879\u6570\u7EC4`);
          }
          options = raw.options.map((option, optionIndex) => parseText(option, `${field}.options[${optionIndex}]`, MAX_OPTION_LENGTH));
        }
        if (type === "enum" && options === void 0) {
          throw new FeatureProtocolError(`${field}.options \u5728 enum \u7C7B\u578B\u4E0B\u5FC5\u586B`);
        }
        if (options !== void 0)
          param.options = options;
        return param;
      });
    }
    function parseFeatureVerificationReport(value) {
      if (!isRecord3(value)) {
        throw new FeatureProtocolError("verification \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      rejectUnknown(value, ["ok", "durationMs", "evidence", "via"], "verification");
      if (typeof value.ok !== "boolean") {
        throw new FeatureProtocolError("verification.ok \u5FC5\u987B\u4E3A boolean");
      }
      if (value.via !== "cli" && value.via !== "agent" && value.via !== "api") {
        throw new FeatureProtocolError("verification.via \u5FC5\u987B\u662F cli/agent/api");
      }
      const report = { ok: value.ok, via: value.via };
      if (value.durationMs !== void 0) {
        if (!Number.isInteger(value.durationMs) || value.durationMs < 0) {
          throw new FeatureProtocolError("verification.durationMs \u5FC5\u987B\u4E3A\u975E\u8D1F\u6574\u6570");
        }
        report.durationMs = value.durationMs;
      }
      if (value.evidence !== void 0) {
        if (typeof value.evidence !== "string") {
          throw new FeatureProtocolError("verification.evidence \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const evidence = value.evidence.slice(0, MAX_EVIDENCE);
        if (hasControlCharacters(evidence.replace(/[\n\r\t]/g, " "))) {
          throw new FeatureProtocolError("verification.evidence \u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26");
        }
        report.evidence = evidence;
      }
      return report;
    }
    function parseFeatureCreateInput(value) {
      if (!isRecord3(value)) {
        throw new FeatureProtocolError("\u529F\u80FD\u6761\u76EE\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknown(value, [
        "clientId",
        "slug",
        "name",
        "summary",
        "scope",
        "invoke",
        "verify",
        "inputs",
        "output",
        "notes",
        "sourceJobId",
        "verification"
      ], "feature");
      const slug = typeof value.slug === "string" ? value.slug : "";
      if (slug.length > MAX_SLUG || !SLUG_PATTERN.test(slug)) {
        throw new FeatureProtocolError("slug \u5FC5\u987B\u4E3A 1-63 \u4F4D\u5C0F\u5199 kebab-case");
      }
      if (value.scope !== "generic" && value.scope !== "machine") {
        throw new FeatureProtocolError("scope \u5FC5\u987B\u662F generic \u6216 machine");
      }
      const input = {
        clientId: parseText(value.clientId, "clientId", MAX_CLIENT_ID),
        slug,
        name: parseText(value.name, "name", MAX_NAME),
        summary: parseText(value.summary, "summary", MAX_SUMMARY),
        scope: value.scope,
        invoke: parseFeatureInvocation(value.invoke, "invoke"),
        verify: parseFeatureInvocation(value.verify, "verify"),
        inputs: parseFeatureInputs(value.inputs),
        output: value.output === void 0 ? "" : parseText(value.output, "output", MAX_OUTPUT, true),
        notes: value.notes === void 0 ? "" : parseText(value.notes, "notes", MAX_NOTES, true),
        sourceJobId: value.sourceJobId === void 0 || value.sourceJobId === null ? null : parseText(value.sourceJobId, "sourceJobId", MAX_CLIENT_ID)
      };
      if (value.verification !== void 0) {
        input.verification = parseFeatureVerificationReport(value.verification);
      }
      return input;
    }
    function parseFeatureUpdateInput(value) {
      if (!isRecord3(value)) {
        throw new FeatureProtocolError("\u66F4\u65B0\u8BF7\u6C42\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      if (Object.keys(value).length === 0) {
        throw new FeatureProtocolError("\u66F4\u65B0\u8BF7\u6C42\u4E0D\u80FD\u4E3A\u7A7A\u5BF9\u8C61");
      }
      rejectUnknown(value, [
        "name",
        "summary",
        "scope",
        "invoke",
        "verify",
        "inputs",
        "output",
        "notes",
        "status"
      ], "feature");
      const input = {};
      if (value.name !== void 0)
        input.name = parseText(value.name, "name", MAX_NAME);
      if (value.summary !== void 0) {
        input.summary = parseText(value.summary, "summary", MAX_SUMMARY);
      }
      if (value.scope !== void 0) {
        if (value.scope !== "generic" && value.scope !== "machine") {
          throw new FeatureProtocolError("scope \u5FC5\u987B\u662F generic \u6216 machine");
        }
        input.scope = value.scope;
      }
      if (value.invoke !== void 0) {
        input.invoke = parseFeatureInvocation(value.invoke, "invoke");
      }
      if (value.verify !== void 0) {
        input.verify = parseFeatureInvocation(value.verify, "verify");
      }
      if (value.inputs !== void 0)
        input.inputs = parseFeatureInputs(value.inputs);
      if (value.output !== void 0) {
        input.output = parseText(value.output, "output", MAX_OUTPUT, true);
      }
      if (value.notes !== void 0) {
        input.notes = parseText(value.notes, "notes", MAX_NOTES, true);
      }
      if (value.status !== void 0) {
        if (value.status !== "draft" && value.status !== "retired") {
          throw new FeatureProtocolError("status \u53EA\u80FD\u6539\u4E3A draft \u6216 retired\uFF1Bactive \u53EA\u80FD\u7531\u9A8C\u8BC1\u4EA7\u751F");
        }
        input.status = value.status;
      }
      return input;
    }
    function parseFeatureContract(invoke, verify, inputs) {
      return {
        invoke: parseFeatureInvocation(invoke, "invoke"),
        verify: parseFeatureInvocation(verify, "verify"),
        inputs: parseFeatureInputs(inputs)
      };
    }
    function getFeatureFreshness(lastVerifiedAt, now = /* @__PURE__ */ new Date()) {
      if (lastVerifiedAt === null)
        return "never";
      const verifiedAt = new Date(lastVerifiedAt).getTime();
      if (Number.isNaN(verifiedAt))
        return "never";
      return now.getTime() - verifiedAt > exports2.FEATURE_STALE_AFTER_DAYS * DAY_MS ? "stale" : "fresh";
    }
  }
});

// ../shared/dist/a2a.js
var require_a2a = __commonJS({
  "../shared/dist/a2a.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.AGENT_ADAPTERS = exports2.A2aProtocolError = exports2.A2A_LIMITS = exports2.ACP_PERMISSION_EXTENSION_URI = exports2.TASK_LIFECYCLE_STATES = exports2.A2A_TASK_STATES = void 0;
    exports2.toA2aTaskState = toA2aTaskState;
    exports2.fromA2aTaskState = fromA2aTaskState;
    exports2.isA2aTaskState = isA2aTaskState;
    exports2.toA2aTask = toA2aTask;
    exports2.parseA2aJsonRpcRequest = parseA2aJsonRpcRequest;
    exports2.parseAgentPlacementInput = parseAgentPlacementInput;
    exports2.parseAgentPlacementUpdate = parseAgentPlacementUpdate;
    exports2.A2A_TASK_STATES = [
      "TASK_STATE_SUBMITTED",
      "TASK_STATE_WORKING",
      "TASK_STATE_INPUT_REQUIRED",
      "TASK_STATE_AUTH_REQUIRED",
      "TASK_STATE_COMPLETED",
      "TASK_STATE_CANCELED",
      "TASK_STATE_REJECTED",
      "TASK_STATE_FAILED"
    ];
    exports2.TASK_LIFECYCLE_STATES = [
      "submitted",
      "working",
      "input-required",
      "auth-required",
      "completed",
      "canceled",
      "rejected",
      "failed"
    ];
    var TO_A2A_STATE = {
      submitted: "TASK_STATE_SUBMITTED",
      working: "TASK_STATE_WORKING",
      "input-required": "TASK_STATE_INPUT_REQUIRED",
      "auth-required": "TASK_STATE_AUTH_REQUIRED",
      completed: "TASK_STATE_COMPLETED",
      canceled: "TASK_STATE_CANCELED",
      rejected: "TASK_STATE_REJECTED",
      failed: "TASK_STATE_FAILED"
    };
    var FROM_A2A_STATE = {
      TASK_STATE_SUBMITTED: "submitted",
      TASK_STATE_WORKING: "working",
      TASK_STATE_INPUT_REQUIRED: "input-required",
      TASK_STATE_AUTH_REQUIRED: "auth-required",
      TASK_STATE_COMPLETED: "completed",
      TASK_STATE_CANCELED: "canceled",
      TASK_STATE_REJECTED: "rejected",
      TASK_STATE_FAILED: "failed"
    };
    function toA2aTaskState(state) {
      return TO_A2A_STATE[state];
    }
    function fromA2aTaskState(state) {
      return FROM_A2A_STATE[state];
    }
    function isA2aTaskState(value) {
      return typeof value === "string" && exports2.A2A_TASK_STATES.includes(value);
    }
    exports2.ACP_PERMISSION_EXTENSION_URI = "https://vcpdeck.dev/a2a/extensions/acp-permission/v1";
    exports2.A2A_LIMITS = {
      maxMessageBytes: 64 * 1024,
      maxTextParts: 32,
      maxMessageIdBytes: 128,
      maxTaskIdBytes: 128,
      maxContextIdBytes: 128,
      maxAgentIdBytes: 128,
      maxIntentBytes: 4096,
      maxCriteria: 32,
      maxCriterionBytes: 1024,
      maxConstraintItems: 64,
      maxConstraintBytes: 1024,
      maxPermissionIdBytes: 128,
      maxHistoryLength: 1e3,
      maxPageSize: 100,
      maxPageTokenBytes: 512
    };
    var A2aProtocolError = class extends Error {
      rpcCode;
      code = "A2A_PROTOCOL_INVALID";
      constructor(message, rpcCode = -32600) {
        super(message);
        this.rpcCode = rpcCode;
        this.name = "A2aProtocolError";
      }
    };
    exports2.A2aProtocolError = A2aProtocolError;
    function toA2aTask(info, history) {
      return {
        id: info.id,
        contextId: info.contextId,
        status: {
          state: toA2aTaskState(info.state),
          timestamp: info.updatedAt
        },
        artifacts: info.artifacts,
        ...history && history.length > 0 ? { history } : {},
        metadata: {
          vcpdeck: {
            agentId: info.agentId,
            intent: info.intent,
            acceptanceCriteria: info.acceptanceCriteria,
            constraints: info.constraints,
            createdAt: info.createdAt,
            updatedAt: info.updatedAt,
            verdict: info.verdict ?? null
          }
        }
      };
    }
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function assertRecord(value, what) {
      if (!isRecord3(value))
        throw new A2aProtocolError(`${what} \u5FC5\u987B\u662F\u5BF9\u8C61`);
    }
    function assertKeys(value, allowed, what) {
      const set = new Set(allowed);
      for (const key of Object.keys(value)) {
        if (!set.has(key)) {
          throw new A2aProtocolError(`${what} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function utf8ByteLength(value) {
      return new TextEncoder().encode(value).byteLength;
    }
    function assertString(value, what, maxBytes) {
      if (typeof value !== "string" || value.length === 0) {
        throw new A2aProtocolError(`${what} \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (utf8ByteLength(value) > maxBytes) {
        throw new A2aProtocolError(`${what} \u8D85\u8FC7 ${maxBytes} \u5B57\u8282\u4E0A\u9650`);
      }
    }
    function assertOptionalString(value, what, maxBytes) {
      if (value !== void 0)
        assertString(value, what, maxBytes);
    }
    function assertBoolean(value, what) {
      if (typeof value !== "boolean") {
        throw new A2aProtocolError(`${what} \u5FC5\u987B\u662F boolean`);
      }
    }
    function assertInteger(value, what, min, max) {
      if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
        throw new A2aProtocolError(`${what} \u5FC5\u987B\u662F ${min}-${max} \u7684\u6574\u6570`);
      }
    }
    function parseStringArray(value, what, maxItems, maxItemBytes) {
      if (!Array.isArray(value) || value.length > maxItems) {
        throw new A2aProtocolError(`${what} \u5FC5\u987B\u662F\u4E0D\u8D85\u8FC7 ${maxItems} \u9879\u7684\u6570\u7EC4`);
      }
      return value.map((item, index) => {
        assertString(item, `${what}[${index}]`, maxItemBytes);
        return item;
      });
    }
    function parseConstraints(value) {
      assertRecord(value, "constraints");
      assertKeys(value, ["allowedPaths", "allowedCommands", "requiredArtifacts"], "constraints");
      const result = {};
      if (value.allowedPaths !== void 0) {
        result.allowedPaths = parseStringArray(value.allowedPaths, "constraints.allowedPaths", exports2.A2A_LIMITS.maxConstraintItems, exports2.A2A_LIMITS.maxConstraintBytes);
      }
      if (value.allowedCommands !== void 0) {
        result.allowedCommands = parseStringArray(value.allowedCommands, "constraints.allowedCommands", exports2.A2A_LIMITS.maxConstraintItems, exports2.A2A_LIMITS.maxConstraintBytes);
      }
      if (value.requiredArtifacts !== void 0) {
        result.requiredArtifacts = parseStringArray(value.requiredArtifacts, "constraints.requiredArtifacts", exports2.A2A_LIMITS.maxConstraintItems, exports2.A2A_LIMITS.maxConstraintBytes);
      }
      return result;
    }
    function parsePermissionExtension(value) {
      assertRecord(value, "extensions.permission");
      assertKeys(value, ["requestId", "optionId"], "extensions.permission");
      assertString(value.requestId, "extensions.permission.requestId", exports2.A2A_LIMITS.maxPermissionIdBytes);
      assertString(value.optionId, "extensions.permission.optionId", exports2.A2A_LIMITS.maxPermissionIdBytes);
      return { requestId: value.requestId, optionId: value.optionId };
    }
    function parseExtensions(value) {
      assertRecord(value, "metadata.extensions");
      assertKeys(value, [exports2.ACP_PERMISSION_EXTENSION_URI], "metadata.extensions");
      const result = {};
      if (value[exports2.ACP_PERMISSION_EXTENSION_URI] !== void 0) {
        result[exports2.ACP_PERMISSION_EXTENSION_URI] = parsePermissionExtension(value[exports2.ACP_PERMISSION_EXTENSION_URI]);
      }
      return result;
    }
    function parseMetadata(value) {
      assertRecord(value, "metadata");
      assertKeys(value, [
        "agentId",
        "intent",
        "acceptanceCriteria",
        "constraints",
        "extensions"
      ], "metadata");
      const result = {};
      if (value.agentId !== void 0) {
        assertString(value.agentId, "metadata.agentId", exports2.A2A_LIMITS.maxAgentIdBytes);
        result.agentId = value.agentId;
      }
      if (value.intent !== void 0) {
        assertString(value.intent, "metadata.intent", exports2.A2A_LIMITS.maxIntentBytes);
        result.intent = value.intent;
      }
      if (value.acceptanceCriteria !== void 0) {
        result.acceptanceCriteria = parseStringArray(value.acceptanceCriteria, "metadata.acceptanceCriteria", exports2.A2A_LIMITS.maxCriteria, exports2.A2A_LIMITS.maxCriterionBytes);
      }
      if (value.constraints !== void 0) {
        result.constraints = parseConstraints(value.constraints);
      }
      if (value.extensions !== void 0) {
        result.extensions = parseExtensions(value.extensions);
      }
      return result;
    }
    function parseMessage(value) {
      assertRecord(value, "message");
      assertKeys(value, ["messageId", "role", "parts", "contextId", "taskId"], "message");
      assertString(value.messageId, "message.messageId", exports2.A2A_LIMITS.maxMessageIdBytes);
      if (value.role !== "user" && value.role !== "agent") {
        throw new A2aProtocolError("message.role \u5FC5\u987B\u662F user \u6216 agent");
      }
      if (!Array.isArray(value.parts) || value.parts.length === 0 || value.parts.length > exports2.A2A_LIMITS.maxTextParts) {
        throw new A2aProtocolError(`message.parts \u5FC5\u987B\u662F 1-${exports2.A2A_LIMITS.maxTextParts} \u9879\u6570\u7EC4`);
      }
      let totalBytes = 0;
      const parts = value.parts.map((part, index) => {
        assertRecord(part, `message.parts[${index}]`);
        assertKeys(part, ["text"], `message.parts[${index}]`);
        assertString(part.text, `message.parts[${index}].text`, exports2.A2A_LIMITS.maxMessageBytes);
        totalBytes += utf8ByteLength(part.text);
        return { text: part.text };
      });
      if (totalBytes > exports2.A2A_LIMITS.maxMessageBytes) {
        throw new A2aProtocolError(`message.parts \u603B\u957F\u5EA6\u8D85\u8FC7 ${exports2.A2A_LIMITS.maxMessageBytes} \u5B57\u8282\u4E0A\u9650`);
      }
      assertOptionalString(value.contextId, "message.contextId", exports2.A2A_LIMITS.maxContextIdBytes);
      assertOptionalString(value.taskId, "message.taskId", exports2.A2A_LIMITS.maxTaskIdBytes);
      const contextId = value.contextId;
      const taskId = value.taskId;
      return {
        messageId: value.messageId,
        role: value.role,
        parts,
        ...contextId !== void 0 ? { contextId } : {},
        ...taskId !== void 0 ? { taskId } : {}
      };
    }
    function parseConfiguration(value) {
      assertRecord(value, "configuration");
      assertKeys(value, ["returnImmediately", "historyLength"], "configuration");
      const result = {};
      if (value.returnImmediately !== void 0) {
        assertBoolean(value.returnImmediately, "configuration.returnImmediately");
        result.returnImmediately = value.returnImmediately;
      }
      if (value.historyLength !== void 0) {
        assertInteger(value.historyLength, "configuration.historyLength", 0, exports2.A2A_LIMITS.maxHistoryLength);
        result.historyLength = value.historyLength;
      }
      return result;
    }
    function parseSendMessageParams(value) {
      assertRecord(value, "params");
      assertKeys(value, ["message", "configuration", "metadata"], "params");
      const result = {
        message: parseMessage(value.message)
      };
      if (value.configuration !== void 0) {
        result.configuration = parseConfiguration(value.configuration);
      }
      if (value.metadata !== void 0) {
        result.metadata = parseMetadata(value.metadata);
      }
      return result;
    }
    function parseGetTaskParams(value) {
      assertRecord(value, "params");
      assertKeys(value, ["id", "historyLength"], "params");
      assertString(value.id, "params.id", exports2.A2A_LIMITS.maxTaskIdBytes);
      const result = { id: value.id };
      if (value.historyLength !== void 0) {
        assertInteger(value.historyLength, "params.historyLength", 0, exports2.A2A_LIMITS.maxHistoryLength);
        result.historyLength = value.historyLength;
      }
      return result;
    }
    function parseListTasksParams(value) {
      assertRecord(value, "params");
      assertKeys(value, [
        "contextId",
        "status",
        "pageSize",
        "pageToken",
        "historyLength",
        "includeArtifacts"
      ], "params");
      const result = {};
      if (value.contextId !== void 0) {
        assertString(value.contextId, "params.contextId", exports2.A2A_LIMITS.maxContextIdBytes);
        result.contextId = value.contextId;
      }
      if (value.status !== void 0) {
        if (!isA2aTaskState(value.status)) {
          throw new A2aProtocolError("params.status \u975E\u6CD5");
        }
        result.status = value.status;
      }
      if (value.pageSize !== void 0) {
        assertInteger(value.pageSize, "params.pageSize", 1, exports2.A2A_LIMITS.maxPageSize);
        result.pageSize = value.pageSize;
      }
      if (value.pageToken !== void 0) {
        assertString(value.pageToken, "params.pageToken", exports2.A2A_LIMITS.maxPageTokenBytes);
        result.pageToken = value.pageToken;
      }
      if (value.historyLength !== void 0) {
        assertInteger(value.historyLength, "params.historyLength", 0, exports2.A2A_LIMITS.maxHistoryLength);
        result.historyLength = value.historyLength;
      }
      if (value.includeArtifacts !== void 0) {
        assertBoolean(value.includeArtifacts, "params.includeArtifacts");
        result.includeArtifacts = value.includeArtifacts;
      }
      return result;
    }
    function parseCancelTaskParams(value) {
      assertRecord(value, "params");
      assertKeys(value, ["id"], "params");
      assertString(value.id, "params.id", exports2.A2A_LIMITS.maxTaskIdBytes);
      return { id: value.id };
    }
    function parseA2aJsonRpcRequest(value) {
      assertRecord(value, "request");
      assertKeys(value, ["jsonrpc", "id", "method", "params"], "request");
      if (value.jsonrpc !== "2.0") {
        throw new A2aProtocolError("jsonrpc \u5FC5\u987B\u662F 2.0");
      }
      if (typeof value.id !== "string" && typeof value.id !== "number") {
        throw new A2aProtocolError("id \u5FC5\u987B\u662F string \u6216 number");
      }
      if (typeof value.id === "string" && value.id.length === 0) {
        throw new A2aProtocolError("id \u4E0D\u5F97\u4E3A\u7A7A\u5B57\u7B26\u4E32");
      }
      if (typeof value.id === "number" && !Number.isFinite(value.id)) {
        throw new A2aProtocolError("id \u5FC5\u987B\u662F\u6709\u9650\u6570\u5B57");
      }
      switch (value.method) {
        case "SendMessage":
          return {
            jsonrpc: "2.0",
            id: value.id,
            method: "SendMessage",
            params: parseSendMessageParams(value.params)
          };
        case "GetTask":
          return {
            jsonrpc: "2.0",
            id: value.id,
            method: "GetTask",
            params: parseGetTaskParams(value.params)
          };
        case "ListTasks":
          return {
            jsonrpc: "2.0",
            id: value.id,
            method: "ListTasks",
            params: parseListTasksParams(value.params)
          };
        case "CancelTask":
          return {
            jsonrpc: "2.0",
            id: value.id,
            method: "CancelTask",
            params: parseCancelTaskParams(value.params)
          };
        default:
          throw new A2aProtocolError(`\u672A\u77E5 method ${String(value.method)}`, -32601);
      }
    }
    exports2.AGENT_ADAPTERS = ["acp", "cli", "builtin"];
    var AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
    function parseAgentArgs(value) {
      return parseStringArray(value, "args", 64, 1024);
    }
    function parseAgentWorkspaceRoots(value) {
      return parseStringArray(value, "workspaceRoots", 32, 2048);
    }
    function parseAgentSkills(value) {
      return parseStringArray(value, "skills", 32, 128);
    }
    function parseAgentAdapter(value) {
      if (value !== "acp" && value !== "cli") {
        throw new A2aProtocolError("adapter \u5FC5\u987B\u662F acp \u6216 cli");
      }
      return value;
    }
    function parseAgentPlacementInput(value) {
      assertRecord(value, "agent placement");
      assertKeys(value, [
        "agentId",
        "name",
        "adapter",
        "clientId",
        "command",
        "args",
        "cwd",
        "workspaceRoots",
        "skills",
        "enabled"
      ], "agent placement");
      assertString(value.agentId, "agentId", 64);
      if (!AGENT_ID_PATTERN.test(value.agentId)) {
        throw new A2aProtocolError("agentId \u5FC5\u987B\u662F\u5C0F\u5199 slug");
      }
      assertString(value.name, "name", 128);
      const adapter = parseAgentAdapter(value.adapter);
      assertString(value.clientId, "clientId", 128);
      assertString(value.command, "command", 1024);
      const args = parseAgentArgs(value.args);
      assertString(value.cwd, "cwd", 2048);
      const workspaceRoots = parseAgentWorkspaceRoots(value.workspaceRoots);
      const result = {
        agentId: value.agentId,
        name: value.name,
        adapter,
        clientId: value.clientId,
        command: value.command,
        args,
        cwd: value.cwd,
        workspaceRoots
      };
      if (value.skills !== void 0) {
        result.skills = parseAgentSkills(value.skills);
      }
      if (value.enabled !== void 0) {
        assertBoolean(value.enabled, "enabled");
        result.enabled = value.enabled;
      }
      return result;
    }
    function parseAgentPlacementUpdate(value) {
      assertRecord(value, "agent placement update");
      assertKeys(value, [
        "name",
        "adapter",
        "command",
        "args",
        "cwd",
        "workspaceRoots",
        "skills",
        "enabled"
      ], "agent placement update");
      if (Object.keys(value).length === 0) {
        throw new A2aProtocolError("placement update \u4E0D\u5F97\u4E3A\u7A7A");
      }
      const result = {};
      if (value.name !== void 0) {
        assertString(value.name, "name", 128);
        result.name = value.name;
      }
      if (value.adapter !== void 0) {
        result.adapter = parseAgentAdapter(value.adapter);
      }
      if (value.command !== void 0) {
        assertString(value.command, "command", 1024);
        result.command = value.command;
      }
      if (value.args !== void 0) {
        result.args = parseAgentArgs(value.args);
      }
      if (value.cwd !== void 0) {
        assertString(value.cwd, "cwd", 2048);
        result.cwd = value.cwd;
      }
      if (value.workspaceRoots !== void 0) {
        result.workspaceRoots = parseAgentWorkspaceRoots(value.workspaceRoots);
      }
      if (value.skills !== void 0) {
        result.skills = parseAgentSkills(value.skills);
      }
      if (value.enabled !== void 0) {
        assertBoolean(value.enabled, "enabled");
        result.enabled = value.enabled;
      }
      return result;
    }
  }
});

// ../shared/dist/acp.js
var require_acp = __commonJS({
  "../shared/dist/acp.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.AcpProtocolError = exports2.ACP_ADAPTER_EVENT_TYPES = void 0;
    exports2.parseAcpSessionUpdate = parseAcpSessionUpdate;
    exports2.parseAcpAdapterEvent = parseAcpAdapterEvent;
    exports2.parseAcpPermissionRequest = parseAcpPermissionRequest;
    exports2.parseAcpPromptResult = parseAcpPromptResult;
    exports2.ACP_ADAPTER_EVENT_TYPES = [
      "agent.message.delta",
      "agent.thought.delta",
      "tool.started",
      "tool.updated",
      "plan.updated",
      "usage.updated",
      "permission.requested",
      "permission.resolved",
      "session.ended"
    ];
    var AcpProtocolError = class extends Error {
      code = "ACP_PROTOCOL_INVALID";
      constructor(message) {
        super(message);
        this.name = "AcpProtocolError";
      }
    };
    exports2.AcpProtocolError = AcpProtocolError;
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function assertRecord(value, what) {
      if (!isRecord3(value))
        throw new AcpProtocolError(`${what} \u5FC5\u987B\u662F\u5BF9\u8C61`);
    }
    function assertKeys(value, allowed, what) {
      const set = new Set(allowed);
      for (const key of Object.keys(value)) {
        if (!set.has(key)) {
          throw new AcpProtocolError(`${what} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function assertString(value, what, allowEmpty = false) {
      if (typeof value !== "string" || !allowEmpty && value.length === 0) {
        throw new AcpProtocolError(`${what} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
    }
    function optionalString(value, what) {
      if (value === void 0)
        return void 0;
      assertString(value, what);
      return value;
    }
    function textContent(value, what) {
      assertRecord(value, what);
      assertKeys(value, ["type", "text"], what);
      if (value.type !== "text") {
        throw new AcpProtocolError(`${what}.type \u5FC5\u987B\u4E3A text`);
      }
      assertString(value.text, `${what}.text`, true);
      return value.text;
    }
    function parseLocations(value) {
      if (!Array.isArray(value)) {
        throw new AcpProtocolError("locations \u5FC5\u987B\u662F\u6570\u7EC4");
      }
      return value.map((item, index) => {
        assertRecord(item, `locations[${index}]`);
        assertKeys(item, ["path", "line"], `locations[${index}]`);
        assertString(item.path, `locations[${index}].path`);
        if (item.line !== void 0 && (typeof item.line !== "number" || !Number.isInteger(item.line) || item.line < 0)) {
          throw new AcpProtocolError(`locations[${index}].line \u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570`);
        }
        return {
          path: item.path,
          ...item.line !== void 0 ? { line: item.line } : {}
        };
      });
    }
    function parseToolCall(value) {
      assertString(value.toolCallId, "toolCallId");
      assertString(value.title, "title");
      const event = {
        type: "tool.started",
        toolCallId: value.toolCallId,
        title: value.title
      };
      const kind = optionalString(value.kind, "kind");
      const status = optionalString(value.status, "status");
      if (kind !== void 0)
        event.kind = kind;
      if (status !== void 0)
        event.status = status;
      if (value.locations !== void 0) {
        event.locations = parseLocations(value.locations);
      }
      return event;
    }
    function parseToolUpdate(value) {
      assertString(value.toolCallId, "toolCallId");
      const event = {
        type: "tool.updated",
        toolCallId: value.toolCallId
      };
      const status = optionalString(value.status, "status");
      const title = optionalString(value.title, "title");
      if (status !== void 0)
        event.status = status;
      if (title !== void 0)
        event.title = title;
      if (value.content !== void 0) {
        if (!Array.isArray(value.content)) {
          throw new AcpProtocolError("content \u5FC5\u987B\u662F\u6570\u7EC4");
        }
        const texts = [];
        for (const [index, block] of value.content.entries()) {
          assertRecord(block, `content[${index}]`);
          if (block.type === "content") {
            assertRecord(block.content, `content[${index}].content`);
            texts.push(textContent(block.content, `content[${index}].content`));
          }
        }
        if (texts.length > 0)
          event.content = texts.join("");
      }
      return event;
    }
    function parsePlan(value) {
      if (!Array.isArray(value.entries)) {
        throw new AcpProtocolError("plan.entries \u5FC5\u987B\u662F\u6570\u7EC4");
      }
      const entries = value.entries.map((entry, index) => {
        assertRecord(entry, `plan.entries[${index}]`);
        assertKeys(entry, ["content", "priority", "status"], `plan.entries[${index}]`);
        assertString(entry.content, `plan.entries[${index}].content`);
        const result = { content: entry.content };
        const priority = optionalString(entry.priority, `plan.entries[${index}].priority`);
        const status = optionalString(entry.status, `plan.entries[${index}].status`);
        if (priority !== void 0)
          result.priority = priority;
        if (status !== void 0)
          result.status = status;
        return result;
      });
      return { type: "plan.updated", entries };
    }
    function parseUsage(value) {
      if (typeof value.used !== "number" || !Number.isInteger(value.used) || value.used < 0 || typeof value.size !== "number" || !Number.isInteger(value.size) || value.size < 0) {
        throw new AcpProtocolError("usage.used/size \u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570");
      }
      const event = {
        type: "usage.updated",
        used: value.used,
        size: value.size
      };
      if (value.cost !== void 0) {
        assertRecord(value.cost, "usage.cost");
        assertKeys(value.cost, ["amount", "currency"], "usage.cost");
        if (typeof value.cost.amount !== "number" || !Number.isFinite(value.cost.amount)) {
          throw new AcpProtocolError("usage.cost.amount \u5FC5\u987B\u662F\u6570\u5B57");
        }
        assertString(value.cost.currency, "usage.cost.currency");
        event.cost = {
          amount: value.cost.amount,
          currency: value.cost.currency
        };
      }
      return event;
    }
    function parseAcpSessionUpdate(value) {
      assertRecord(value, "session/update");
      if (typeof value.sessionUpdate !== "string") {
        throw new AcpProtocolError("sessionUpdate \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      switch (value.sessionUpdate) {
        case "agent_message_chunk": {
          assertString(value.messageId, "messageId");
          return {
            type: "agent.message.delta",
            messageId: value.messageId,
            text: textContent(value.content, "content")
          };
        }
        case "agent_thought_chunk":
          return {
            type: "agent.thought.delta",
            text: textContent(value.content, "content")
          };
        case "tool_call":
          return parseToolCall(value);
        case "tool_call_update":
          return parseToolUpdate(value);
        case "plan":
          return parsePlan(value);
        case "usage_update":
          return parseUsage(value);
        default:
          return null;
      }
    }
    function parseAcpAdapterEvent(value) {
      assertRecord(value, "acp event");
      assertString(value.type, "acp event.type");
      switch (value.type) {
        case "agent.message.delta":
          assertKeys(value, ["type", "messageId", "text"], "agent.message.delta");
          assertString(value.messageId, "messageId");
          assertString(value.text, "text", true);
          return { type: "agent.message.delta", messageId: value.messageId, text: value.text };
        case "agent.thought.delta":
          assertKeys(value, ["type", "text"], "agent.thought.delta");
          assertString(value.text, "text", true);
          return { type: "agent.thought.delta", text: value.text };
        case "tool.started": {
          assertKeys(value, ["type", "toolCallId", "title", "kind", "status", "locations"], "tool.started");
          assertString(value.toolCallId, "toolCallId");
          assertString(value.title, "title");
          const event = {
            type: "tool.started",
            toolCallId: value.toolCallId,
            title: value.title
          };
          const kind = optionalString(value.kind, "kind");
          const status = optionalString(value.status, "status");
          if (kind !== void 0)
            event.kind = kind;
          if (status !== void 0)
            event.status = status;
          if (value.locations !== void 0) {
            event.locations = parseLocations(value.locations);
          }
          return event;
        }
        case "tool.updated": {
          assertKeys(value, ["type", "toolCallId", "status", "title", "content"], "tool.updated");
          assertString(value.toolCallId, "toolCallId");
          const event = {
            type: "tool.updated",
            toolCallId: value.toolCallId
          };
          const status = optionalString(value.status, "status");
          const title = optionalString(value.title, "title");
          if (status !== void 0)
            event.status = status;
          if (title !== void 0)
            event.title = title;
          if (value.content !== void 0) {
            assertString(value.content, "content", true);
            event.content = value.content;
          }
          return event;
        }
        case "plan.updated": {
          assertKeys(value, ["type", "entries"], "plan.updated");
          if (!Array.isArray(value.entries)) {
            throw new AcpProtocolError("plan.entries \u5FC5\u987B\u662F\u6570\u7EC4");
          }
          const entries = value.entries.map((entry, index) => {
            assertRecord(entry, `plan.entries[${index}]`);
            assertKeys(entry, ["content", "priority", "status"], `plan.entries[${index}]`);
            assertString(entry.content, `plan.entries[${index}].content`);
            const item = { content: entry.content };
            const priority = optionalString(entry.priority, `plan.entries[${index}].priority`);
            const status = optionalString(entry.status, `plan.entries[${index}].status`);
            if (priority !== void 0)
              item.priority = priority;
            if (status !== void 0)
              item.status = status;
            return item;
          });
          return { type: "plan.updated", entries };
        }
        case "usage.updated": {
          assertKeys(value, ["type", "used", "size", "cost"], "usage.updated");
          if (typeof value.used !== "number" || !Number.isInteger(value.used) || value.used < 0 || typeof value.size !== "number" || !Number.isInteger(value.size) || value.size < 0) {
            throw new AcpProtocolError("usage.used/size \u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570");
          }
          const event = {
            type: "usage.updated",
            used: value.used,
            size: value.size
          };
          if (value.cost !== void 0) {
            assertRecord(value.cost, "usage.cost");
            assertKeys(value.cost, ["amount", "currency"], "usage.cost");
            if (typeof value.cost.amount !== "number" || !Number.isFinite(value.cost.amount)) {
              throw new AcpProtocolError("usage.cost.amount \u5FC5\u987B\u662F\u6570\u5B57");
            }
            assertString(value.cost.currency, "usage.cost.currency");
            event.cost = { amount: value.cost.amount, currency: value.cost.currency };
          }
          return event;
        }
        case "permission.requested": {
          assertKeys(value, ["type", "requestId", "toolCallId", "title", "options"], "permission.requested");
          assertString(value.requestId, "requestId");
          assertString(value.toolCallId, "toolCallId");
          const title = optionalString(value.title, "title");
          if (!Array.isArray(value.options) || value.options.length === 0) {
            throw new AcpProtocolError("permission.options \u5FC5\u987B\u662F\u975E\u7A7A\u6570\u7EC4");
          }
          const options = value.options.map((option, index) => {
            assertRecord(option, `options[${index}]`);
            assertKeys(option, ["optionId", "name", "kind"], `options[${index}]`);
            assertString(option.optionId, `options[${index}].optionId`);
            assertString(option.name, `options[${index}].name`);
            assertString(option.kind, `options[${index}].kind`);
            return {
              optionId: option.optionId,
              name: option.name,
              kind: option.kind
            };
          });
          return {
            type: "permission.requested",
            requestId: value.requestId,
            toolCallId: value.toolCallId,
            ...title !== void 0 ? { title } : {},
            options
          };
        }
        case "permission.resolved": {
          assertKeys(value, ["type", "requestId", "optionId", "outcome"], "permission.resolved");
          assertString(value.requestId, "requestId");
          if (value.outcome === "selected") {
            assertString(value.optionId, "optionId");
            return {
              type: "permission.resolved",
              requestId: value.requestId,
              optionId: value.optionId,
              outcome: "selected"
            };
          }
          if (value.outcome === "cancelled") {
            if (value.optionId !== void 0) {
              throw new AcpProtocolError("cancelled \u4E0D\u80FD\u5E26 optionId");
            }
            return {
              type: "permission.resolved",
              requestId: value.requestId,
              outcome: "cancelled"
            };
          }
          throw new AcpProtocolError("permission.resolved.outcome \u975E\u6CD5");
        }
        case "session.ended": {
          assertKeys(value, ["type", "reason", "code"], "session.ended");
          if (value.reason !== "exited" && value.reason !== "closed" && value.reason !== "error") {
            throw new AcpProtocolError("session.ended.reason \u975E\u6CD5");
          }
          if (value.code !== void 0 && (typeof value.code !== "number" || !Number.isInteger(value.code) || value.code < 0)) {
            throw new AcpProtocolError("session.ended.code \u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570");
          }
          return {
            type: "session.ended",
            reason: value.reason,
            ...value.code !== void 0 ? { code: value.code } : {}
          };
        }
        default:
          throw new AcpProtocolError(`\u672A\u77E5 ACP event ${value.type}`);
      }
    }
    function parseAcpPermissionRequest(value, requestId) {
      assertRecord(value, "session/request_permission params");
      assertKeys(value, ["sessionId", "toolCall", "options"], "params");
      assertString(value.sessionId, "sessionId");
      assertRecord(value.toolCall, "toolCall");
      assertString(value.toolCall.toolCallId, "toolCall.toolCallId");
      const title = optionalString(value.toolCall.title, "toolCall.title");
      if (!Array.isArray(value.options) || value.options.length === 0) {
        throw new AcpProtocolError("options \u5FC5\u987B\u662F\u975E\u7A7A\u6570\u7EC4");
      }
      const options = value.options.map((option, index) => {
        assertRecord(option, `options[${index}]`);
        assertKeys(option, ["optionId", "name", "kind"], `options[${index}]`);
        assertString(option.optionId, `options[${index}].optionId`);
        assertString(option.name, `options[${index}].name`);
        assertString(option.kind, `options[${index}].kind`);
        return {
          optionId: option.optionId,
          name: option.name,
          kind: option.kind
        };
      });
      return {
        requestId,
        sessionId: value.sessionId,
        toolCallId: value.toolCall.toolCallId,
        ...title !== void 0 ? { title } : {},
        options
      };
    }
    function parseAcpPromptResult(value) {
      assertRecord(value, "session/prompt result");
      assertString(value.stopReason, "stopReason");
      return { stopReason: value.stopReason };
    }
  }
});

// ../shared/dist/task-client.js
var require_task_client = __commonJS({
  "../shared/dist/task-client.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.TaskClientProtocolError = exports2.TASK_CLIENT_ACTIONS = void 0;
    exports2.parseTaskClientCommand = parseTaskClientCommand;
    exports2.parseTaskClientEvent = parseTaskClientEvent;
    exports2.parseTaskCommandResult = parseTaskCommandResult;
    exports2.TASK_CLIENT_ACTIONS = [
      "start",
      "prompt",
      "cancel",
      "permission",
      "close"
    ];
    var TaskClientProtocolError = class extends Error {
      code = "TASK_CLIENT_PROTOCOL_INVALID";
      constructor(message) {
        super(message);
        this.name = "TaskClientProtocolError";
      }
    };
    exports2.TaskClientProtocolError = TaskClientProtocolError;
    function isRecord3(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function assertRecord(value, what) {
      if (!isRecord3(value))
        throw new TaskClientProtocolError(`${what} \u5FC5\u987B\u662F\u5BF9\u8C61`);
    }
    function assertKeys(value, allowed, what) {
      const set = new Set(allowed);
      for (const key of Object.keys(value)) {
        if (!set.has(key)) {
          throw new TaskClientProtocolError(`${what} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function assertString(value, what, maxBytes = 4096) {
      if (typeof value !== "string" || value.length === 0) {
        throw new TaskClientProtocolError(`${what} \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (new TextEncoder().encode(value).byteLength > maxBytes) {
        throw new TaskClientProtocolError(`${what} \u8D85\u8FC7 ${maxBytes} \u5B57\u8282\u4E0A\u9650`);
      }
    }
    function assertSeq(value) {
      if (!Number.isInteger(value) || value < 1) {
        throw new TaskClientProtocolError("seq \u5FC5\u987B\u662F\u6B63\u6574\u6570");
      }
    }
    function assertBase(value) {
      assertString(value.requestId, "requestId", 128);
      assertString(value.taskId, "taskId", 128);
      assertString(value.attemptId, "attemptId", 128);
      return {
        requestId: value.requestId,
        taskId: value.taskId,
        attemptId: value.attemptId
      };
    }
    function parseTaskClientCommand(value) {
      assertRecord(value, "task command");
      if (typeof value.action !== "string") {
        throw new TaskClientProtocolError("action \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      const action = value.action;
      switch (action) {
        case "start": {
          assertKeys(value, [
            "requestId",
            "action",
            "taskId",
            "attemptId",
            "command",
            "args",
            "cwd",
            "prompt"
          ], "start");
          const base = assertBase(value);
          assertString(value.command, "command", 1024);
          if (!Array.isArray(value.args)) {
            throw new TaskClientProtocolError("args \u5FC5\u987B\u662F\u6570\u7EC4");
          }
          const args = value.args.map((arg, index) => {
            assertString(arg, `args[${index}]`, 1024);
            return arg;
          });
          assertString(value.cwd, "cwd", 2048);
          if (value.prompt !== void 0) {
            assertString(value.prompt, "prompt", 256 * 1024);
          }
          return {
            ...base,
            action: "start",
            command: value.command,
            args,
            cwd: value.cwd,
            ...value.prompt !== void 0 ? { prompt: value.prompt } : {}
          };
        }
        case "prompt": {
          assertKeys(value, ["requestId", "action", "taskId", "attemptId", "text"], "prompt");
          const base = assertBase(value);
          assertString(value.text, "text", 256 * 1024);
          return { ...base, action: "prompt", text: value.text };
        }
        case "cancel": {
          assertKeys(value, ["requestId", "action", "taskId", "attemptId"], "cancel");
          return { ...assertBase(value), action: "cancel" };
        }
        case "permission": {
          assertKeys(value, [
            "requestId",
            "action",
            "taskId",
            "attemptId",
            "permissionRequestId",
            "outcome"
          ], "permission");
          const base = assertBase(value);
          assertString(value.permissionRequestId, "permissionRequestId", 128);
          assertRecord(value.outcome, "outcome");
          assertKeys(value.outcome, ["outcome", "optionId"], "outcome");
          if (value.outcome.outcome === "selected") {
            assertString(value.outcome.optionId, "outcome.optionId", 128);
            return {
              ...base,
              action: "permission",
              permissionRequestId: value.permissionRequestId,
              outcome: {
                outcome: "selected",
                optionId: value.outcome.optionId
              }
            };
          }
          if (value.outcome.outcome === "cancelled") {
            return {
              ...base,
              action: "permission",
              permissionRequestId: value.permissionRequestId,
              outcome: { outcome: "cancelled" }
            };
          }
          throw new TaskClientProtocolError("outcome.outcome \u975E\u6CD5");
        }
        case "close": {
          assertKeys(value, ["requestId", "action", "taskId", "attemptId"], "close");
          return { ...assertBase(value), action: "close" };
        }
        default:
          throw new TaskClientProtocolError(`\u672A\u77E5 action ${action}`);
      }
    }
    function parseTaskClientEvent(value) {
      assertRecord(value, "task event");
      assertKeys(value, ["taskId", "attemptId", "seq", "event"], "task event");
      assertString(value.taskId, "taskId", 128);
      assertString(value.attemptId, "attemptId", 128);
      assertSeq(value.seq);
      assertRecord(value.event, "event");
      assertString(value.event.type, "event.type", 64);
      return value;
    }
    function parseTaskCommandResult(value) {
      assertRecord(value, "task command result");
      assertKeys(value, ["requestId", "ok", "sessionId", "stopReason", "error"], "task command result");
      assertString(value.requestId, "requestId", 128);
      if (typeof value.ok !== "boolean") {
        throw new TaskClientProtocolError("ok \u5FC5\u987B\u662F boolean");
      }
      if (value.sessionId !== void 0) {
        assertString(value.sessionId, "sessionId", 128);
      }
      if (value.stopReason !== void 0) {
        assertString(value.stopReason, "stopReason", 64);
      }
      if (value.error !== void 0) {
        assertRecord(value.error, "error");
        assertKeys(value.error, ["code", "message"], "error");
        assertString(value.error.code, "error.code", 128);
        assertString(value.error.message, "error.message", 512);
      }
      return value;
    }
  }
});

// ../shared/dist/mcp.js
var require_mcp = __commonJS({
  "../shared/dist/mcp.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.McpProtocolError = exports2.MCP_LIMITS = exports2.MCP_ERROR_CODES = exports2.MCP_META_TOOL_NAMES = exports2.MCP_DEFAULT_PROFILE_SLUG = exports2.MCP_DEFAULT_PROFILE_ID = exports2.MCP_VCP_UPSTREAM_SLUG = exports2.MCP_VCP_UPSTREAM_ID = exports2.MCP_BUILTIN_UPSTREAM_SLUG = exports2.MCP_BUILTIN_UPSTREAM_ID = exports2.MCP_AUDIT_STATUSES = exports2.MCP_UPSTREAM_HEALTH_STATUSES = exports2.MCP_TOOL_RISK_LEVELS = exports2.MCP_EXPOSURE_MODES = exports2.MCP_HTTP_TRANSPORTS = exports2.MCP_EXTERNAL_TRANSPORTS = exports2.MCP_UPSTREAM_TRANSPORTS = exports2.MCP_PROTOCOL_VERSIONS = void 0;
    exports2.isManagedMcpTransport = isManagedMcpTransport;
    exports2.isValidMcpSlug = isValidMcpSlug;
    exports2.validateUpstreamHttpUrl = validateUpstreamHttpUrl;
    exports2.compileMcpGlob = compileMcpGlob;
    exports2.isMcpToolAllowed = isMcpToolAllowed;
    exports2.parseMcpServersJson = parseMcpServersJson;
    exports2.parseMcpUpstreamCreateInput = parseMcpUpstreamCreateInput;
    exports2.parseMcpUpstreamUpdateInput = parseMcpUpstreamUpdateInput;
    exports2.parseMcpProfileCreateInput = parseMcpProfileCreateInput;
    exports2.parseMcpProfileUpdateInput = parseMcpProfileUpdateInput;
    exports2.parseMcpJsonRpcRequest = parseMcpJsonRpcRequest;
    exports2.MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];
    exports2.MCP_UPSTREAM_TRANSPORTS = [
      "builtin",
      "vcp-human",
      "streamable-http",
      "sse",
      "stdio"
    ];
    exports2.MCP_EXTERNAL_TRANSPORTS = [
      "streamable-http",
      "sse",
      "stdio"
    ];
    exports2.MCP_HTTP_TRANSPORTS = ["streamable-http", "sse"];
    exports2.MCP_EXPOSURE_MODES = ["lazy-meta", "eager"];
    exports2.MCP_TOOL_RISK_LEVELS = ["read", "write", "unknown"];
    exports2.MCP_UPSTREAM_HEALTH_STATUSES = [
      "unknown",
      "healthy",
      "error"
    ];
    exports2.MCP_AUDIT_STATUSES = ["ok", "error", "denied"];
    exports2.MCP_BUILTIN_UPSTREAM_ID = "mcp-upstream-vcpdeck";
    exports2.MCP_BUILTIN_UPSTREAM_SLUG = "vcpdeck";
    exports2.MCP_VCP_UPSTREAM_ID = "mcp-upstream-vcp";
    exports2.MCP_VCP_UPSTREAM_SLUG = "vcp";
    function isManagedMcpTransport(transport) {
      return transport === "builtin" || transport === "vcp-human";
    }
    exports2.MCP_DEFAULT_PROFILE_ID = "mcp-profile-default";
    exports2.MCP_DEFAULT_PROFILE_SLUG = "default";
    exports2.MCP_META_TOOL_NAMES = [
      "mcp_list_catalog",
      "mcp_search_tools",
      "mcp_describe_tools",
      "mcp_call_tool"
    ];
    exports2.MCP_ERROR_CODES = {
      INVALID_INPUT: "MCP_INVALID_INPUT",
      UPSTREAM_NOT_FOUND: "MCP_UPSTREAM_NOT_FOUND",
      PROFILE_NOT_FOUND: "MCP_PROFILE_NOT_FOUND",
      SLUG_CONFLICT: "MCP_SLUG_CONFLICT",
      KEY_UNAVAILABLE: "MCP_KEY_UNAVAILABLE",
      UPSTREAM_UNREACHABLE: "MCP_UPSTREAM_UNREACHABLE",
      UPSTREAM_PROTOCOL_ERROR: "MCP_UPSTREAM_PROTOCOL_ERROR",
      TOOL_NOT_FOUND: "MCP_TOOL_NOT_FOUND",
      TOOL_DENIED: "MCP_TOOL_DENIED",
      INVALID_TOOL_ARGS: "MCP_INVALID_TOOL_ARGS",
      BUILTIN_IMMUTABLE: "MCP_BUILTIN_IMMUTABLE",
      STDIO_DISABLED: "MCP_STDIO_DISABLED"
    };
    exports2.MCP_LIMITS = {
      slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
      maxNameLength: 80,
      maxDescriptionLength: 500,
      maxUrlLength: 2048,
      maxHeaderCount: 20,
      maxHeaderNameLength: 128,
      maxHeaderValueLength: 4096,
      minTimeoutMs: 1e3,
      maxTimeoutMs: 3e5,
      defaultTimeoutMs: 3e4,
      stdioDefaultTimeoutMs: 6e4,
      maxCommandLength: 512,
      maxArgsCount: 64,
      maxArgLength: 2048,
      maxCwdLength: 1024,
      maxEnvCount: 64,
      maxEnvNameLength: 128,
      maxEnvValueLength: 8192,
      envNamePattern: /^[A-Za-z_][A-Za-z0-9_]*$/,
      minOutputBytes: 1024,
      defaultOutputBytes: 16384,
      maxOutputBytes: 262144,
      maxToolNameLength: 64,
      maxPinnedTools: 20,
      maxRulePatterns: 100,
      maxRulePatternLength: 128
    };
    var McpProtocolError = class extends Error {
      rpcCode;
      code = exports2.MCP_ERROR_CODES.INVALID_INPUT;
      constructor(message, rpcCode = -32600) {
        super(message);
        this.rpcCode = rpcCode;
        this.name = "McpProtocolError";
      }
    };
    exports2.McpProtocolError = McpProtocolError;
    function isValidMcpSlug(value) {
      return typeof value === "string" && exports2.MCP_LIMITS.slugPattern.test(value) && !value.includes("__");
    }
    function parseMcpSlug(raw) {
      const slug = parseRequiredString(raw, "slug", 32);
      if (!isValidMcpSlug(slug)) {
        throw new McpProtocolError("slug \u5FC5\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4EC5\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u77ED\u6A2A\u7EBF\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B\u8FDE\u7EED\u53CC\u4E0B\u5212\u7EBF '__'\uFF08\u6700\u957F 32 \u4F4D\uFF09", -32602);
      }
      return slug;
    }
    function validateUpstreamHttpUrl(raw) {
      if (typeof raw !== "string") {
        throw new McpProtocolError("\u4E0A\u6E38 url \u5FC5\u987B\u662F\u5B57\u7B26\u4E32", -32602);
      }
      const trimmed = raw.trim();
      if (trimmed.length === 0 || trimmed.length > exports2.MCP_LIMITS.maxUrlLength) {
        throw new McpProtocolError("\u4E0A\u6E38 url \u957F\u5EA6\u65E0\u6548", -32602);
      }
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new McpProtocolError("\u4E0A\u6E38 url \u683C\u5F0F\u65E0\u6548", -32602);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new McpProtocolError("\u4E0A\u6E38 url \u4EC5\u652F\u6301 http \u6216 https \u534F\u8BAE", -32602);
      }
      if (parsed.username || parsed.password) {
        throw new McpProtocolError("\u4E0A\u6E38 url \u4E0D\u5141\u8BB8\u5185\u5D4C\u7528\u6237\u540D/\u5BC6\u7801\uFF0C\u8BF7\u4F7F\u7528 headers \u4F20\u5165\u51ED\u636E", -32602);
      }
      return parsed.toString();
    }
    function compileMcpGlob(pattern) {
      const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      const regexBody = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
      return new RegExp(`^${regexBody}$`);
    }
    function isMcpToolAllowed(rawName, exposedName, allowTools, denyTools) {
      for (const pattern of denyTools) {
        const re = compileMcpGlob(pattern);
        if (re.test(rawName) || re.test(exposedName)) {
          return false;
        }
      }
      if (allowTools.length === 0)
        return true;
      for (const pattern of allowTools) {
        const re = compileMcpGlob(pattern);
        if (re.test(rawName) || re.test(exposedName)) {
          return true;
        }
      }
      return false;
    }
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function parseRequiredString(value, field, maxLength) {
      if (typeof value !== "string") {
        throw new McpProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`, -32602);
      }
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.length > maxLength) {
        throw new McpProtocolError(`${field} \u957F\u5EA6\u5FC5\u987B\u5728 1\u2013${maxLength} \u4E4B\u95F4`, -32602);
      }
      return trimmed;
    }
    function parseOptionalDescription(value, field) {
      if (value === void 0)
        return "";
      if (typeof value !== "string") {
        throw new McpProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`, -32602);
      }
      const trimmed = value.trim();
      if (trimmed.length > exports2.MCP_LIMITS.maxDescriptionLength) {
        throw new McpProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${exports2.MCP_LIMITS.maxDescriptionLength} \u5B57\u7B26`, -32602);
      }
      return trimmed;
    }
    function parseOptionalBoolean2(value, field) {
      if (value === void 0)
        return void 0;
      if (typeof value !== "boolean") {
        throw new McpProtocolError(`${field} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`, -32602);
      }
      return value;
    }
    function parseHeadersMap(value, field) {
      if (!isPlainObject(value)) {
        throw new McpProtocolError(`${field} \u5FC5\u987B\u662F\u952E\u503C\u5BF9\u5BF9\u8C61`, -32602);
      }
      const entries = Object.entries(value);
      if (entries.length > exports2.MCP_LIMITS.maxHeaderCount) {
        throw new McpProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${exports2.MCP_LIMITS.maxHeaderCount} \u9879`, -32602);
      }
      const out = {};
      for (const [rawKey, rawVal] of entries) {
        const key = rawKey.trim();
        if (key.length === 0 || key.length > exports2.MCP_LIMITS.maxHeaderNameLength || /[\r\n:]/.test(key)) {
          throw new McpProtocolError(`${field} \u5305\u542B\u975E\u6CD5 Header \u540D`, -32602);
        }
        if (typeof rawVal !== "string" || rawVal.length === 0 || rawVal.length > exports2.MCP_LIMITS.maxHeaderValueLength || /[\r\n]/.test(rawVal)) {
          throw new McpProtocolError(`${field}["${key}"] \u503C\u975E\u6CD5`, -32602);
        }
        out[key] = rawVal;
      }
      return out;
    }
    function parseTimeoutMs(value) {
      if (value === void 0)
        return void 0;
      if (typeof value !== "number" || !Number.isInteger(value) || value < exports2.MCP_LIMITS.minTimeoutMs || value > exports2.MCP_LIMITS.maxTimeoutMs) {
        throw new McpProtocolError(`timeoutMs \u5FC5\u987B\u662F ${exports2.MCP_LIMITS.minTimeoutMs}\u2013${exports2.MCP_LIMITS.maxTimeoutMs} \u7684\u6574\u6570`, -32602);
      }
      return value;
    }
    function parseMaxOutputBytes(value) {
      if (value === void 0)
        return void 0;
      if (typeof value !== "number" || !Number.isInteger(value) || value < exports2.MCP_LIMITS.minOutputBytes || value > exports2.MCP_LIMITS.maxOutputBytes) {
        throw new McpProtocolError(`maxOutputBytes \u5FC5\u987B\u662F ${exports2.MCP_LIMITS.minOutputBytes}\u2013${exports2.MCP_LIMITS.maxOutputBytes} \u7684\u6574\u6570`, -32602);
      }
      return value;
    }
    function parseStringList(value, field, maxItems, maxItemLen) {
      if (!Array.isArray(value)) {
        throw new McpProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4`, -32602);
      }
      if (value.length > maxItems) {
        throw new McpProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxItems} \u9879`, -32602);
      }
      const out = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of value) {
        const text = parseRequiredString(item, `${field}[]`, maxItemLen);
        if (!seen.has(text)) {
          seen.add(text);
          out.push(text);
        }
      }
      return out;
    }
    function parseBindings(value) {
      if (!Array.isArray(value)) {
        throw new McpProtocolError("bindings \u5FC5\u987B\u662F\u6570\u7EC4", -32602);
      }
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      for (const item of value) {
        if (!isPlainObject(item)) {
          throw new McpProtocolError("bindings \u5143\u7D20\u5FC5\u987B\u662F\u5BF9\u8C61", -32602);
        }
        const upstreamId = parseRequiredString(item.upstreamId, "upstreamId", 128);
        if (seen.has(upstreamId)) {
          throw new McpProtocolError(`bindings \u4E2D\u5B58\u5728\u91CD\u590D\u7684 upstreamId: ${upstreamId}`, -32602);
        }
        seen.add(upstreamId);
        const allowTools = item.allowTools === void 0 ? [] : parseStringList(item.allowTools, "allowTools", exports2.MCP_LIMITS.maxRulePatterns, exports2.MCP_LIMITS.maxRulePatternLength);
        const denyTools = item.denyTools === void 0 ? [] : parseStringList(item.denyTools, "denyTools", exports2.MCP_LIMITS.maxRulePatterns, exports2.MCP_LIMITS.maxRulePatternLength);
        out.push({ upstreamId, allowTools, denyTools });
      }
      return out;
    }
    function parseCommandString(value) {
      if (typeof value !== "string") {
        throw new McpProtocolError("command \u5FC5\u987B\u662F\u5B57\u7B26\u4E32", -32602);
      }
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.length > exports2.MCP_LIMITS.maxCommandLength) {
        throw new McpProtocolError(`command \u957F\u5EA6\u5FC5\u987B\u5728 1\u2013${exports2.MCP_LIMITS.maxCommandLength} \u4E4B\u95F4`, -32602);
      }
      if (/[\0\r\n]/.test(trimmed)) {
        throw new McpProtocolError("command \u4E0D\u80FD\u5305\u542B\u7A7A\u5B57\u8282\u6216\u6362\u884C\u7B26", -32602);
      }
      return trimmed;
    }
    function parseCommandArgsList(value) {
      if (!Array.isArray(value)) {
        throw new McpProtocolError("args \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4", -32602);
      }
      if (value.length > exports2.MCP_LIMITS.maxArgsCount) {
        throw new McpProtocolError(`args \u4E0D\u80FD\u8D85\u8FC7 ${exports2.MCP_LIMITS.maxArgsCount} \u9879`, -32602);
      }
      const out = [];
      for (const item of value) {
        if (typeof item !== "string") {
          throw new McpProtocolError("args[] \u5FC5\u987B\u662F\u5B57\u7B26\u4E32", -32602);
        }
        if (item.length > exports2.MCP_LIMITS.maxArgLength) {
          throw new McpProtocolError(`args[] \u5355\u9879\u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.MCP_LIMITS.maxArgLength}`, -32602);
        }
        if (item.includes("\0")) {
          throw new McpProtocolError("args[] \u4E0D\u80FD\u5305\u542B\u7A7A\u5B57\u8282", -32602);
        }
        out.push(item);
      }
      return out;
    }
    function parseOptionalCwd(value) {
      if (value === void 0)
        return void 0;
      if (value === null)
        return null;
      if (typeof value !== "string") {
        throw new McpProtocolError("cwd \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null", -32602);
      }
      const trimmed = value.trim();
      if (trimmed.length === 0)
        return null;
      if (trimmed.length > exports2.MCP_LIMITS.maxCwdLength) {
        throw new McpProtocolError(`cwd \u4E0D\u80FD\u8D85\u8FC7 ${exports2.MCP_LIMITS.maxCwdLength} \u5B57\u7B26`, -32602);
      }
      if (/[\0\r\n]/.test(trimmed)) {
        throw new McpProtocolError("cwd \u4E0D\u80FD\u5305\u542B\u7A7A\u5B57\u8282\u6216\u6362\u884C\u7B26", -32602);
      }
      return trimmed;
    }
    function parseEnvMap(value, field) {
      if (!isPlainObject(value)) {
        throw new McpProtocolError(`${field} \u5FC5\u987B\u662F\u952E\u503C\u5BF9\u5BF9\u8C61`, -32602);
      }
      const entries = Object.entries(value);
      if (entries.length > exports2.MCP_LIMITS.maxEnvCount) {
        throw new McpProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${exports2.MCP_LIMITS.maxEnvCount} \u9879`, -32602);
      }
      const out = {};
      for (const [rawKey, rawVal] of entries) {
        const key = rawKey.trim();
        if (key.length === 0 || key.length > exports2.MCP_LIMITS.maxEnvNameLength || !exports2.MCP_LIMITS.envNamePattern.test(key)) {
          throw new McpProtocolError(`${field} \u5305\u542B\u975E\u6CD5\u73AF\u5883\u53D8\u91CF\u540D: ${rawKey}`, -32602);
        }
        if (typeof rawVal !== "string" || rawVal.length > exports2.MCP_LIMITS.maxEnvValueLength || rawVal.includes("\0")) {
          throw new McpProtocolError(`${field}["${key}"] \u503C\u975E\u6CD5`, -32602);
        }
        out[key] = rawVal;
      }
      return out;
    }
    function normalizeMcpSlugCandidate(rawKey) {
      let slug = rawKey.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/_{2,}/g, "_").replace(/-+/g, "-").replace(/^[-_]+|[-_]+$/g, "");
      if (!slug || !/^[a-z]/.test(slug)) {
        slug = `mcp-${slug || "server"}`.replace(/[-_]+$/g, "");
      }
      if (slug === exports2.MCP_BUILTIN_UPSTREAM_SLUG) {
        slug = "vcpdeck-ext";
      }
      if (slug.length > 32) {
        slug = slug.slice(0, 32).replace(/[-_]+$/g, "");
      }
      return slug || "mcp-server";
    }
    function parseSingleStdioEntry(key, raw) {
      if (!isPlainObject(raw)) {
        throw new McpProtocolError(`MCP \u914D\u7F6E "${key}" \u5FC5\u987B\u662F\u5BF9\u8C61`, -32602);
      }
      const command = parseCommandString(raw.command);
      const args = raw.args === void 0 ? [] : parseCommandArgsList(raw.args);
      const cwd = parseOptionalCwd(raw.cwd) ?? null;
      const env = raw.env === void 0 ? {} : parseEnvMap(raw.env, "env");
      return {
        key,
        suggestedSlug: normalizeMcpSlugCandidate(key),
        name: key,
        command,
        args,
        cwd,
        env
      };
    }
    function parseMcpServersJson(rawText) {
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new McpProtocolError("JSON \u683C\u5F0F\u65E0\u6548", -32602);
      }
      if (!isPlainObject(parsed)) {
        throw new McpProtocolError("MCP \u914D\u7F6E\u6839\u8282\u70B9\u5FC5\u987B\u662F JSON \u5BF9\u8C61", -32602);
      }
      if (typeof parsed.command === "string") {
        return [parseSingleStdioEntry("mcp-server", parsed)];
      }
      const serversNode = isPlainObject(parsed.mcpServers) ? parsed.mcpServers : parsed;
      const entries = Object.entries(serversNode);
      if (entries.length === 0) {
        throw new McpProtocolError("\u672A\u5728\u914D\u7F6E\u4E2D\u627E\u5230\u4EFB\u4F55 MCP \u670D\u52A1\u6761\u76EE", -32602);
      }
      const out = [];
      for (const [key, val] of entries) {
        if (!isPlainObject(val) || val.command === void 0) {
          throw new McpProtocolError(`\u670D\u52A1 "${key}" \u7F3A\u5C11 command \u5B57\u6BB5\uFF08\u5F53\u524D\u4EC5\u652F\u6301\u5BFC\u5165 stdio MCP \u914D\u7F6E\uFF09`, -32602);
        }
        out.push(parseSingleStdioEntry(key, val));
      }
      return out;
    }
    function parseOptionalProxyId(raw) {
      if (raw === void 0)
        return void 0;
      if (raw === null || raw === "")
        return null;
      if (typeof raw !== "string") {
        throw new McpProtocolError("proxyId \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null", -32602);
      }
      const trimmed = raw.trim();
      if (trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
        throw new McpProtocolError("proxyId \u683C\u5F0F\u65E0\u6548", -32602);
      }
      return trimmed;
    }
    function parseMcpUpstreamCreateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new McpProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61", -32602);
      }
      const slug = parseMcpSlug(raw.slug);
      if (slug === exports2.MCP_BUILTIN_UPSTREAM_SLUG) {
        throw new McpProtocolError("slug 'vcpdeck' \u4E3A\u5185\u5EFA\u4E0A\u6E38\u4FDD\u7559", -32602);
      }
      const name = parseRequiredString(raw.name, "name", exports2.MCP_LIMITS.maxNameLength);
      const description = parseOptionalDescription(raw.description, "description");
      if (typeof raw.transport !== "string" || !exports2.MCP_EXTERNAL_TRANSPORTS.includes(raw.transport)) {
        throw new McpProtocolError(`transport \u5FC5\u987B\u662F ${exports2.MCP_EXTERNAL_TRANSPORTS.join(" \u6216 ")}`, -32602);
      }
      const transport = raw.transport;
      const enabled = parseOptionalBoolean2(raw.enabled, "enabled") ?? true;
      const proxyId = parseOptionalProxyId(raw.proxyId) ?? null;
      if (transport === "stdio") {
        if (raw.url !== void 0 && raw.url !== null && raw.url !== "") {
          throw new McpProtocolError("stdio \u4E0A\u6E38\u4E0D\u5141\u8BB8\u8BBE\u7F6E url", -32602);
        }
        const hasHeaders = isPlainObject(raw.publicHeaders) && Object.keys(raw.publicHeaders).length > 0 || isPlainObject(raw.secretHeaders) && Object.keys(raw.secretHeaders).length > 0;
        if (hasHeaders) {
          throw new McpProtocolError("stdio \u4E0A\u6E38\u4E0D\u652F\u6301 HTTP Headers", -32602);
        }
        const command = parseCommandString(raw.command);
        const args = raw.args === void 0 ? [] : parseCommandArgsList(raw.args);
        const cwd = parseOptionalCwd(raw.cwd) ?? null;
        const timeoutMs2 = parseTimeoutMs(raw.timeoutMs) ?? exports2.MCP_LIMITS.stdioDefaultTimeoutMs;
        const publicEnv = raw.publicEnv === void 0 ? {} : parseEnvMap(raw.publicEnv, "publicEnv");
        const secretEnv = raw.secretEnv === void 0 ? {} : parseEnvMap(raw.secretEnv, "secretEnv");
        return {
          slug,
          name,
          description,
          transport,
          command,
          args,
          cwd,
          timeoutMs: timeoutMs2,
          enabled,
          publicEnv,
          secretEnv,
          proxyId
        };
      }
      const hasStdioFields = raw.command !== void 0 || Array.isArray(raw.args) && raw.args.length > 0 || raw.cwd !== void 0 && raw.cwd !== null && raw.cwd !== "" || isPlainObject(raw.publicEnv) && Object.keys(raw.publicEnv).length > 0 || isPlainObject(raw.secretEnv) && Object.keys(raw.secretEnv).length > 0;
      if (hasStdioFields) {
        throw new McpProtocolError(`${transport} \u4E0A\u6E38\u4E0D\u652F\u6301 command/args/env \u5B57\u6BB5`, -32602);
      }
      const url = validateUpstreamHttpUrl(raw.url);
      const timeoutMs = parseTimeoutMs(raw.timeoutMs) ?? exports2.MCP_LIMITS.defaultTimeoutMs;
      const publicHeaders = raw.publicHeaders === void 0 ? {} : parseHeadersMap(raw.publicHeaders, "publicHeaders");
      const secretHeaders = raw.secretHeaders === void 0 ? {} : parseHeadersMap(raw.secretHeaders, "secretHeaders");
      return {
        slug,
        name,
        description,
        transport,
        url,
        timeoutMs,
        enabled,
        publicHeaders,
        secretHeaders,
        proxyId
      };
    }
    function parseMcpUpstreamUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new McpProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61", -32602);
      }
      const out = {};
      if (raw.name !== void 0) {
        out.name = parseRequiredString(raw.name, "name", exports2.MCP_LIMITS.maxNameLength);
      }
      if (raw.description !== void 0) {
        out.description = parseOptionalDescription(raw.description, "description");
      }
      if (raw.transport !== void 0) {
        if (typeof raw.transport !== "string" || !exports2.MCP_EXTERNAL_TRANSPORTS.includes(raw.transport)) {
          throw new McpProtocolError(`transport \u5FC5\u987B\u662F ${exports2.MCP_EXTERNAL_TRANSPORTS.join(" \u6216 ")}`, -32602);
        }
        out.transport = raw.transport;
      }
      if (raw.url !== void 0) {
        out.url = validateUpstreamHttpUrl(raw.url);
      }
      if (raw.command !== void 0) {
        out.command = parseCommandString(raw.command);
      }
      if (raw.args !== void 0) {
        out.args = parseCommandArgsList(raw.args);
      }
      if (raw.cwd !== void 0) {
        out.cwd = parseOptionalCwd(raw.cwd) ?? null;
      }
      if (raw.timeoutMs !== void 0) {
        out.timeoutMs = parseTimeoutMs(raw.timeoutMs);
      }
      if (raw.enabled !== void 0) {
        out.enabled = parseOptionalBoolean2(raw.enabled, "enabled");
      }
      if (raw.publicHeaders !== void 0) {
        out.publicHeaders = parseHeadersMap(raw.publicHeaders, "publicHeaders");
      }
      if (raw.secretHeaders !== void 0) {
        out.secretHeaders = raw.secretHeaders === null ? null : parseHeadersMap(raw.secretHeaders, "secretHeaders");
      }
      if (raw.publicEnv !== void 0) {
        out.publicEnv = parseEnvMap(raw.publicEnv, "publicEnv");
      }
      if (raw.secretEnv !== void 0) {
        out.secretEnv = raw.secretEnv === null ? null : parseEnvMap(raw.secretEnv, "secretEnv");
      }
      const proxyId = parseOptionalProxyId(raw.proxyId);
      if (proxyId !== void 0) {
        out.proxyId = proxyId;
      }
      if (out.transport === "stdio" && out.url !== void 0) {
        throw new McpProtocolError("stdio \u4E0A\u6E38\u4E0D\u5141\u8BB8\u8BBE\u7F6E url", -32602);
      }
      if ((out.transport === "streamable-http" || out.transport === "sse") && (out.command !== void 0 || out.args !== void 0 && out.args.length > 0 || out.cwd !== void 0 && out.cwd !== null)) {
        throw new McpProtocolError(`${out.transport} \u4E0A\u6E38\u4E0D\u652F\u6301 command/args/cwd`, -32602);
      }
      return out;
    }
    function parseMcpProfileCreateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new McpProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61", -32602);
      }
      const slug = parseMcpSlug(raw.slug);
      const name = parseRequiredString(raw.name, "name", exports2.MCP_LIMITS.maxNameLength);
      const description = parseOptionalDescription(raw.description, "description");
      let exposureMode = "lazy-meta";
      if (raw.exposureMode !== void 0) {
        if (typeof raw.exposureMode !== "string" || !exports2.MCP_EXPOSURE_MODES.includes(raw.exposureMode)) {
          throw new McpProtocolError(`exposureMode \u5FC5\u987B\u662F ${exports2.MCP_EXPOSURE_MODES.join(" \u6216 ")}`, -32602);
        }
        exposureMode = raw.exposureMode;
      }
      const pinnedTools = raw.pinnedTools === void 0 ? [] : parseStringList(raw.pinnedTools, "pinnedTools", exports2.MCP_LIMITS.maxPinnedTools, exports2.MCP_LIMITS.maxToolNameLength);
      const maxOutputBytes = parseMaxOutputBytes(raw.maxOutputBytes) ?? exports2.MCP_LIMITS.defaultOutputBytes;
      const enabled = parseOptionalBoolean2(raw.enabled, "enabled") ?? true;
      const bindings = raw.bindings === void 0 ? [] : parseBindings(raw.bindings);
      return {
        slug,
        name,
        description,
        exposureMode,
        pinnedTools,
        maxOutputBytes,
        enabled,
        bindings
      };
    }
    function parseMcpProfileUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new McpProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61", -32602);
      }
      const out = {};
      if (raw.name !== void 0) {
        out.name = parseRequiredString(raw.name, "name", exports2.MCP_LIMITS.maxNameLength);
      }
      if (raw.description !== void 0) {
        out.description = parseOptionalDescription(raw.description, "description");
      }
      if (raw.exposureMode !== void 0) {
        if (typeof raw.exposureMode !== "string" || !exports2.MCP_EXPOSURE_MODES.includes(raw.exposureMode)) {
          throw new McpProtocolError(`exposureMode \u5FC5\u987B\u662F ${exports2.MCP_EXPOSURE_MODES.join(" \u6216 ")}`, -32602);
        }
        out.exposureMode = raw.exposureMode;
      }
      if (raw.pinnedTools !== void 0) {
        out.pinnedTools = parseStringList(raw.pinnedTools, "pinnedTools", exports2.MCP_LIMITS.maxPinnedTools, exports2.MCP_LIMITS.maxToolNameLength);
      }
      if (raw.maxOutputBytes !== void 0) {
        out.maxOutputBytes = parseMaxOutputBytes(raw.maxOutputBytes);
      }
      if (raw.enabled !== void 0) {
        out.enabled = parseOptionalBoolean2(raw.enabled, "enabled");
      }
      if (raw.bindings !== void 0) {
        out.bindings = parseBindings(raw.bindings);
      }
      return out;
    }
    function parseMcpJsonRpcRequest(raw) {
      if (!isPlainObject(raw)) {
        throw new McpProtocolError("JSON-RPC \u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61", -32600);
      }
      if (raw.jsonrpc !== "2.0") {
        throw new McpProtocolError("jsonrpc \u5FC5\u987B\u4E3A '2.0'", -32600);
      }
      if (typeof raw.method !== "string" || raw.method.trim().length === 0) {
        throw new McpProtocolError("method \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32", -32600);
      }
      let id;
      if ("id" in raw && raw.id !== void 0) {
        if (typeof raw.id !== "string" && typeof raw.id !== "number" && raw.id !== null) {
          throw new McpProtocolError("id \u5FC5\u987B\u662F string\u3001number \u6216 null", -32600);
        }
        id = raw.id;
      }
      let params;
      if ("params" in raw && raw.params !== void 0) {
        if (!isPlainObject(raw.params)) {
          throw new McpProtocolError("params \u5FC5\u987B\u662F\u5BF9\u8C61", -32602);
        }
        params = raw.params;
      }
      return {
        jsonrpc: "2.0",
        ...id !== void 0 ? { id } : {},
        method: raw.method,
        ...params !== void 0 ? { params } : {}
      };
    }
  }
});

// ../shared/dist/mcp-oauth.js
var require_mcp_oauth = __commonJS({
  "../shared/dist/mcp-oauth.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.MCP_OAUTH_ERROR_CODES = void 0;
    exports2.isAllowedOAuthRedirectUri = isAllowedOAuthRedirectUri;
    exports2.parseOptionalPublicOrigin = parseOptionalPublicOrigin;
    exports2.parseGoogleEmailBindings = parseGoogleEmailBindings;
    exports2.parseMcpOAuthConfigUpdateInput = parseMcpOAuthConfigUpdateInput;
    exports2.MCP_OAUTH_ERROR_CODES = {
      DISABLED: "MCP_OAUTH_DISABLED",
      INVALID_REQUEST: "invalid_request",
      INVALID_CLIENT: "invalid_client",
      INVALID_GRANT: "invalid_grant",
      UNAUTHORIZED_CLIENT: "unauthorized_client",
      UNSUPPORTED_GRANT_TYPE: "unsupported_grant_type",
      ACCESS_DENIED: "access_denied",
      GOOGLE_DISABLED: "MCP_OAUTH_GOOGLE_DISABLED",
      GOOGLE_FORBIDDEN: "MCP_OAUTH_GOOGLE_FORBIDDEN"
    };
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function isAllowedOAuthRedirectUri(raw) {
      if (typeof raw !== "string")
        return false;
      const trimmed = raw.trim();
      if (trimmed.length === 0 || trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) {
        return false;
      }
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        return false;
      }
      if (parsed.hash)
        return false;
      if (parsed.protocol === "https:")
        return true;
      if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")) {
        return true;
      }
      return false;
    }
    function parseOptionalPublicOrigin(raw) {
      if (raw === void 0 || raw === null)
        return null;
      if (typeof raw !== "string") {
        throw new Error("publicOrigin \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
      }
      const trimmed = raw.trim();
      if (trimmed.length === 0)
        return null;
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error("publicOrigin \u5FC5\u987B\u662F\u5408\u6CD5 URL Origin");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("publicOrigin \u4EC5\u652F\u6301 http \u6216 https");
      }
      return parsed.origin;
    }
    function parseGoogleEmailBindings(raw) {
      if (!Array.isArray(raw)) {
        throw new Error("googleAllowedEmails \u5FC5\u987B\u662F\u6570\u7EC4");
      }
      if (raw.length > 100) {
        throw new Error("googleAllowedEmails \u6700\u591A 100 \u6761");
      }
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      for (const item of raw) {
        if (!isPlainObject(item)) {
          throw new Error("googleAllowedEmails \u5143\u7D20\u5FC5\u987B\u662F\u5BF9\u8C61");
        }
        if (typeof item.email !== "string" || typeof item.identityId !== "string") {
          throw new Error("\u6BCF\u6761\u6620\u5C04\u5FC5\u987B\u5305\u542B\u5B57\u7B26\u4E32 email \u4E0E identityId");
        }
        const email = item.email.trim().toLowerCase();
        const identityId = item.identityId.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          throw new Error(`\u90AE\u7BB1\u683C\u5F0F\u65E0\u6548: ${email}`);
        }
        if (identityId.length === 0 || identityId.length > 128) {
          throw new Error("identityId \u65E0\u6548");
        }
        if (seen.has(email))
          continue;
        seen.add(email);
        out.push({ email, identityId });
      }
      return out;
    }
    function parseMcpOAuthConfigUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new Error("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      const out = {};
      if (raw.enabled !== void 0) {
        if (typeof raw.enabled !== "boolean")
          throw new Error("enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        out.enabled = raw.enabled;
      }
      if (raw.publicOrigin !== void 0) {
        out.publicOrigin = parseOptionalPublicOrigin(raw.publicOrigin);
      }
      if (raw.allowDynamicRegistration !== void 0) {
        if (typeof raw.allowDynamicRegistration !== "boolean") {
          throw new Error("allowDynamicRegistration \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        out.allowDynamicRegistration = raw.allowDynamicRegistration;
      }
      if (raw.accessTokenTtlSec !== void 0) {
        if (typeof raw.accessTokenTtlSec !== "number" || !Number.isInteger(raw.accessTokenTtlSec) || raw.accessTokenTtlSec < 300 || raw.accessTokenTtlSec > 86400) {
          throw new Error("accessTokenTtlSec \u5FC5\u987B\u662F 300\u201386400 \u4E4B\u95F4\u7684\u6574\u6570");
        }
        out.accessTokenTtlSec = raw.accessTokenTtlSec;
      }
      if (raw.refreshTokenTtlSec !== void 0) {
        if (typeof raw.refreshTokenTtlSec !== "number" || !Number.isInteger(raw.refreshTokenTtlSec) || raw.refreshTokenTtlSec < 3600 || raw.refreshTokenTtlSec > 31536e3) {
          throw new Error("refreshTokenTtlSec \u5FC5\u987B\u662F 3600\u201331536000 \u4E4B\u95F4\u7684\u6574\u6570");
        }
        out.refreshTokenTtlSec = raw.refreshTokenTtlSec;
      }
      if (raw.googleEnabled !== void 0) {
        if (typeof raw.googleEnabled !== "boolean") {
          throw new Error("googleEnabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        out.googleEnabled = raw.googleEnabled;
      }
      if (raw.googleClientId !== void 0) {
        if (raw.googleClientId === null || raw.googleClientId === "") {
          out.googleClientId = null;
        } else if (typeof raw.googleClientId === "string") {
          const trimmed = raw.googleClientId.trim();
          if (trimmed.length > 256 || /[\r\n\0]/.test(trimmed)) {
            throw new Error("googleClientId \u683C\u5F0F\u65E0\u6548");
          }
          out.googleClientId = trimmed;
        } else {
          throw new Error("googleClientId \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
        }
      }
      if (raw.googleClientSecret !== void 0) {
        if (raw.googleClientSecret === null || raw.googleClientSecret === "") {
          out.googleClientSecret = null;
        } else if (typeof raw.googleClientSecret === "string") {
          if (raw.googleClientSecret.length > 512 || /[\r\n\0]/.test(raw.googleClientSecret)) {
            throw new Error("googleClientSecret \u683C\u5F0F\u65E0\u6548");
          }
          out.googleClientSecret = raw.googleClientSecret;
        } else {
          throw new Error("googleClientSecret \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
        }
      }
      if (raw.googleAllowedEmails !== void 0) {
        out.googleAllowedEmails = parseGoogleEmailBindings(raw.googleAllowedEmails);
      }
      if (raw.googleProxyId !== void 0) {
        if (raw.googleProxyId === null || raw.googleProxyId === "") {
          out.googleProxyId = null;
        } else if (typeof raw.googleProxyId === "string") {
          const trimmed = raw.googleProxyId.trim();
          if (trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
            throw new Error("googleProxyId \u683C\u5F0F\u65E0\u6548");
          }
          out.googleProxyId = trimmed;
        } else {
          throw new Error("googleProxyId \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
        }
      }
      return out;
    }
  }
});

// ../shared/dist/proxy.js
var require_proxy = __commonJS({
  "../shared/dist/proxy.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.ProxyProtocolError = exports2.PROXY_LIMITS = exports2.PROXY_ERROR_CODES = exports2.OUTBOUND_PROXY_PROTOCOLS = void 0;
    exports2.isValidProxySlug = isValidProxySlug;
    exports2.validateProxyHost = validateProxyHost;
    exports2.parseOutboundProxyCreateInput = parseOutboundProxyCreateInput;
    exports2.parseOutboundProxyUpdateInput = parseOutboundProxyUpdateInput;
    exports2.parseOutboundProxyTestInput = parseOutboundProxyTestInput;
    exports2.buildOutboundProxyUrl = buildOutboundProxyUrl;
    exports2.buildOutboundProxyEnv = buildOutboundProxyEnv;
    exports2.redactProxyUrl = redactProxyUrl;
    exports2.OUTBOUND_PROXY_PROTOCOLS = ["http", "https", "socks5"];
    exports2.PROXY_ERROR_CODES = {
      INVALID_INPUT: "PROXY_INVALID_INPUT",
      NOT_FOUND: "PROXY_NOT_FOUND",
      SLUG_CONFLICT: "PROXY_SLUG_CONFLICT",
      IN_USE: "PROXY_IN_USE",
      DISABLED: "PROXY_DISABLED",
      KEY_UNAVAILABLE: "PROXY_KEY_UNAVAILABLE",
      TEST_FAILED: "PROXY_TEST_FAILED",
      ADMIN_REQUIRED: "PROXY_ADMIN_REQUIRED"
    };
    exports2.PROXY_LIMITS = {
      slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
      maxSlugLength: 32,
      maxNameLength: 80,
      maxDescriptionLength: 500,
      maxHostLength: 255,
      maxUsernameLength: 128,
      maxPasswordLength: 512,
      minPort: 1,
      maxPort: 65535,
      defaultTestUrl: "https://www.gstatic.com/generate_204",
      maxTestUrlLength: 2048
    };
    var ProxyProtocolError = class extends Error {
      code = exports2.PROXY_ERROR_CODES.INVALID_INPUT;
      constructor(message) {
        super(message);
        this.name = "ProxyProtocolError";
      }
    };
    exports2.ProxyProtocolError = ProxyProtocolError;
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function isValidProxySlug(value) {
      return typeof value === "string" && exports2.PROXY_LIMITS.slugPattern.test(value) && !value.includes("__");
    }
    function parseProxySlug(raw) {
      if (typeof raw !== "string") {
        throw new ProxyProtocolError("slug \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      const trimmed = raw.trim();
      if (!isValidProxySlug(trimmed)) {
        throw new ProxyProtocolError("slug \u5FC5\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4EC5\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u77ED\u6A2A\u7EBF\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B '__'\uFF08\u6700\u957F 32 \u4F4D\uFF09");
      }
      return trimmed;
    }
    function parseRequiredText(raw, field, maxLen) {
      if (typeof raw !== "string") {
        throw new ProxyProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim();
      if (trimmed.length === 0 || trimmed.length > maxLen) {
        throw new ProxyProtocolError(`${field} \u957F\u5EA6\u5FC5\u987B\u5728 1 \u5230 ${maxLen} \u4E4B\u95F4`);
      }
      if (/[\r\n\0]/.test(trimmed)) {
        throw new ProxyProtocolError(`${field} \u4E0D\u80FD\u5305\u542B\u6362\u884C\u6216\u63A7\u5236\u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseOptionalDescription(raw) {
      if (raw === void 0 || raw === null)
        return "";
      if (typeof raw !== "string") {
        throw new ProxyProtocolError("description \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      const trimmed = raw.trim();
      if (trimmed.length > exports2.PROXY_LIMITS.maxDescriptionLength) {
        throw new ProxyProtocolError(`description \u6700\u957F ${exports2.PROXY_LIMITS.maxDescriptionLength} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseProtocol(raw) {
      if (typeof raw !== "string" || !exports2.OUTBOUND_PROXY_PROTOCOLS.includes(raw)) {
        throw new ProxyProtocolError(`protocol \u5FC5\u987B\u662F ${exports2.OUTBOUND_PROXY_PROTOCOLS.join("\u3001")}`);
      }
      return raw;
    }
    function validateProxyHost(raw) {
      const host = parseRequiredText(raw, "host", exports2.PROXY_LIMITS.maxHostLength);
      if (host.includes("://") || /[\s/@?#\\]/.test(host) || host.startsWith("-")) {
        throw new ProxyProtocolError("host \u53EA\u80FD\u586B\u5199\u4E3B\u673A\u540D\u6216 IP \u5730\u5740\uFF0C\u4E0D\u80FD\u5305\u542B\u534F\u8BAE\u524D\u7F00\u3001\u7A7A\u683C\u3001@ \u6216\u8DEF\u5F84");
      }
      return host;
    }
    function parsePort(raw) {
      const port = typeof raw === "string" ? Number(raw.trim()) : raw;
      if (typeof port !== "number" || !Number.isInteger(port) || port < exports2.PROXY_LIMITS.minPort || port > exports2.PROXY_LIMITS.maxPort) {
        throw new ProxyProtocolError(`port \u5FC5\u987B\u662F ${exports2.PROXY_LIMITS.minPort}\u2013${exports2.PROXY_LIMITS.maxPort} \u4E4B\u95F4\u7684\u6574\u6570`);
      }
      return port;
    }
    function parseOptionalUsername(raw) {
      if (raw === void 0 || raw === null)
        return null;
      if (typeof raw !== "string") {
        throw new ProxyProtocolError("username \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
      }
      const trimmed = raw.trim();
      if (trimmed.length === 0)
        return null;
      if (trimmed.length > exports2.PROXY_LIMITS.maxUsernameLength || /[\r\n\0]/.test(trimmed)) {
        throw new ProxyProtocolError(`username \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.PROXY_LIMITS.maxUsernameLength} \u4E14\u4E0D\u80FD\u542B\u63A7\u5236\u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseOptionalPassword(raw) {
      if (raw === void 0 || raw === null)
        return null;
      if (typeof raw !== "string") {
        throw new ProxyProtocolError("password \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
      }
      if (raw.length === 0)
        return null;
      if (raw.length > exports2.PROXY_LIMITS.maxPasswordLength || /[\r\n\0]/.test(raw)) {
        throw new ProxyProtocolError(`password \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.PROXY_LIMITS.maxPasswordLength} \u4E14\u4E0D\u80FD\u542B\u63A7\u5236\u5B57\u7B26`);
      }
      return raw;
    }
    function parseOptionalBoolean2(raw, field) {
      if (raw === void 0)
        return void 0;
      if (typeof raw !== "boolean") {
        throw new ProxyProtocolError(`${field} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
      }
      return raw;
    }
    function parseOutboundProxyCreateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new ProxyProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      const slug = parseProxySlug(raw.slug);
      const name = parseRequiredText(raw.name, "name", exports2.PROXY_LIMITS.maxNameLength);
      const description = parseOptionalDescription(raw.description);
      const protocol = parseProtocol(raw.protocol);
      const host = validateProxyHost(raw.host);
      const port = parsePort(raw.port);
      const username = parseOptionalUsername(raw.username);
      const password = parseOptionalPassword(raw.password);
      if (password !== null && username === null) {
        throw new ProxyProtocolError("\u8BBE\u7F6E\u4EE3\u7406\u5BC6\u7801\u65F6\u5FC5\u987B\u540C\u65F6\u63D0\u4F9B username");
      }
      const enabled = parseOptionalBoolean2(raw.enabled, "enabled") ?? true;
      return {
        slug,
        name,
        description,
        protocol,
        host,
        port,
        username,
        password,
        enabled
      };
    }
    function parseOutboundProxyUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new ProxyProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      const out = {};
      if (raw.name !== void 0) {
        out.name = parseRequiredText(raw.name, "name", exports2.PROXY_LIMITS.maxNameLength);
      }
      if (raw.description !== void 0) {
        out.description = parseOptionalDescription(raw.description);
      }
      if (raw.protocol !== void 0) {
        out.protocol = parseProtocol(raw.protocol);
      }
      if (raw.host !== void 0) {
        out.host = validateProxyHost(raw.host);
      }
      if (raw.port !== void 0) {
        out.port = parsePort(raw.port);
      }
      if (raw.username !== void 0) {
        out.username = parseOptionalUsername(raw.username);
      }
      if (raw.password !== void 0) {
        out.password = parseOptionalPassword(raw.password);
      }
      if (raw.enabled !== void 0) {
        out.enabled = parseOptionalBoolean2(raw.enabled, "enabled");
      }
      return out;
    }
    function parseOutboundProxyTestInput(raw) {
      if (raw === void 0 || raw === null)
        return {};
      if (!isPlainObject(raw)) {
        throw new ProxyProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      if (raw.targetUrl === void 0 || raw.targetUrl === null || raw.targetUrl === "") {
        return {};
      }
      if (typeof raw.targetUrl !== "string") {
        throw new ProxyProtocolError("targetUrl \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      const trimmed = raw.targetUrl.trim();
      if (trimmed.length > exports2.PROXY_LIMITS.maxTestUrlLength) {
        throw new ProxyProtocolError("targetUrl \u8FC7\u957F");
      }
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new ProxyProtocolError("targetUrl \u683C\u5F0F\u65E0\u6548");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new ProxyProtocolError("targetUrl \u4EC5\u652F\u6301 http \u6216 https \u534F\u8BAE");
      }
      if (parsed.username || parsed.password) {
        throw new ProxyProtocolError("targetUrl \u4E0D\u5141\u8BB8\u643A\u5E26\u5185\u5D4C\u51ED\u636E");
      }
      return { targetUrl: parsed.toString() };
    }
    function buildOutboundProxyUrl(params) {
      const scheme = params.protocol === "socks5" ? "socks5h" : params.protocol;
      const formattedHost = params.host.includes(":") && !params.host.startsWith("[") ? `[${params.host}]` : params.host;
      let auth = "";
      if (params.username) {
        auth = encodeURIComponent(params.username);
        if (params.password) {
          auth += `:${encodeURIComponent(params.password)}`;
        }
        auth += "@";
      }
      return `${scheme}://${auth}${formattedHost}:${params.port}`;
    }
    function buildOutboundProxyEnv(proxyUrl) {
      return {
        HTTP_PROXY: proxyUrl,
        HTTPS_PROXY: proxyUrl,
        ALL_PROXY: proxyUrl
      };
    }
    function redactProxyUrl(rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.username || parsed.password) {
          parsed.username = parsed.username ? "***" : "";
          parsed.password = parsed.password ? "***" : "";
        }
        return parsed.toString();
      } catch {
        return rawUrl.replace(/\/\/[^/@]+@/g, "//***:***@");
      }
    }
  }
});

// ../shared/dist/vcp-bridge.js
var require_vcp_bridge = __commonJS({
  "../shared/dist/vcp-bridge.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.VcpBridgeProtocolError = exports2.VCP_BRIDGE_ERROR_CODES = exports2.VCP_BRIDGE_LIMITS = exports2.VCP_BRIDGE_DEFAULT_SENDER_NAME = exports2.VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE = exports2.VCP_BRIDGE_DEFAULT_HUMAN_TOOL_URL = exports2.VCP_BRIDGE_DEFAULT_VCP_URL = exports2.VCP_BRIDGE_CONNECTION_ID = void 0;
    exports2.isLoopbackHostname = isLoopbackHostname;
    exports2.cleanVcpPersonaText = cleanVcpPersonaText;
    exports2.validateVcpBridgeUrl = validateVcpBridgeUrl;
    exports2.parseVcpBridgeConfigInput = parseVcpBridgeConfigInput;
    exports2.parseVcpAgentBindingCreateInput = parseVcpAgentBindingCreateInput;
    exports2.parseVcpAgentBindingUpdateInput = parseVcpAgentBindingUpdateInput;
    exports2.parseVcpMemorySearchInput = parseVcpMemorySearchInput;
    exports2.parseVcpDiaryWriteInput = parseVcpDiaryWriteInput;
    exports2.parseVcpOneRingReadInput = parseVcpOneRingReadInput;
    exports2.parseVcpOneRingSyncInput = parseVcpOneRingSyncInput;
    exports2.parseVcpSkillName = parseVcpSkillName;
    exports2.parseVcpSkillRelPath = parseVcpSkillRelPath;
    exports2.parseVcpPluginCallInput = parseVcpPluginCallInput;
    exports2.VCP_BRIDGE_CONNECTION_ID = "default";
    exports2.VCP_BRIDGE_DEFAULT_VCP_URL = "http://127.0.0.1:6005";
    exports2.VCP_BRIDGE_DEFAULT_HUMAN_TOOL_URL = "http://127.0.0.1:6007";
    exports2.VCP_BRIDGE_DEFAULT_FRONTEND_SOURCE = "VCPDeck";
    exports2.VCP_BRIDGE_DEFAULT_SENDER_NAME = "User";
    exports2.VCP_BRIDGE_LIMITS = {
      maxNameLength: 64,
      maxDiaries: 32,
      maxCoreTags: 16,
      maxQueryLength: 2e3,
      maxConversationMessages: 12,
      maxConversationMessageLength: 4e3,
      maxK: 100,
      maxOneRingLimit: 50,
      maxDiaryContentLength: 2e4,
      maxOneRingTextLength: 4e3,
      maxTitleLength: 64,
      maxPersonaTextLength: 64e3
    };
    exports2.VCP_BRIDGE_ERROR_CODES = {
      PROTOCOL_INVALID: "VCP_PROTOCOL_INVALID",
      NOT_CONFIGURED: "VCP_NOT_CONFIGURED",
      DISABLED: "VCP_DISABLED",
      ADMIN_REQUIRED: "VCP_ADMIN_REQUIRED",
      KEY_UNAVAILABLE: "VCP_KEY_UNAVAILABLE",
      SSRF_BLOCKED: "VCP_SSRF_BLOCKED",
      COOLDOWN_ACTIVE: "VCP_COOLDOWN_ACTIVE",
      AGENT_NOT_FOUND: "VCP_AGENT_NOT_FOUND",
      AGENT_CONFLICT: "VCP_AGENT_CONFLICT",
      AUTO_DIARY_DISABLED: "VCP_AUTO_DIARY_DISABLED",
      PLUGIN_NOT_FOUND: "VCP_PLUGIN_NOT_FOUND",
      SKILL_NOT_FOUND: "VCP_SKILL_NOT_FOUND",
      SKILLS_UNSUPPORTED: "VCP_SKILLS_UNSUPPORTED",
      UPSTREAM_FAILED: "VCP_UPSTREAM_FAILED"
    };
    var VcpBridgeProtocolError = class extends Error {
      code = exports2.VCP_BRIDGE_ERROR_CODES.PROTOCOL_INVALID;
      constructor(message) {
        super(message);
        this.name = "VcpBridgeProtocolError";
      }
    };
    exports2.VcpBridgeProtocolError = VcpBridgeProtocolError;
    function asPlainObject(value, label) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new VcpBridgeProtocolError(`${label} \u5FC5\u987B\u662F JSON \u5BF9\u8C61`);
      }
      return value;
    }
    function asOptionalBoolean(value, field) {
      if (value === void 0)
        return void 0;
      if (typeof value !== "boolean") {
        throw new VcpBridgeProtocolError(`${field} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
      }
      return value;
    }
    function asBoundedInt(value, field, min, max) {
      if (value === void 0)
        return void 0;
      if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
        throw new VcpBridgeProtocolError(`${field} \u5FC5\u987B\u662F ${min}..${max} \u4E4B\u95F4\u7684\u6574\u6570`);
      }
      return value;
    }
    function sanitizeSegment(raw, field, maxLen) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > maxLen || /[\\/:*?"<>|\r\n]/.test(trimmed) || trimmed.includes("..")) {
        throw new VcpBridgeProtocolError(`${field} \u975E\u6CD5\uFF08\u7981\u6B62\u7A7A\u503C\u3001\u8DEF\u5F84\u5206\u9694\u7B26\u6216 ..\uFF0C\u6700\u957F ${maxLen} \u5B57\u7B26\uFF09`);
      }
      return trimmed;
    }
    function normalizeStringArray(raw, field, maxItems, maxItemLen = 128) {
      let items;
      if (Array.isArray(raw)) {
        items = raw.map((item) => {
          if (typeof item !== "string") {
            throw new VcpBridgeProtocolError(`${field} \u6210\u5458\u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
          }
          return item.trim();
        });
      } else if (typeof raw === "string") {
        items = raw.split(/[,，\n]/).map((item) => item.trim());
      } else {
        throw new VcpBridgeProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4\u6216\u9017\u53F7\u5206\u9694\u5B57\u7B26\u4E32`);
      }
      const unique = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of items) {
        if (!item)
          continue;
        if (item.length > maxItemLen || /[\r\n]/.test(item)) {
          throw new VcpBridgeProtocolError(`${field} \u6761\u76EE\u957F\u5EA6\u4E0D\u5F97\u8D85\u8FC7 ${maxItemLen} \u4E14\u4E0D\u80FD\u542B\u6362\u884C`);
        }
        if (!seen.has(item)) {
          seen.add(item);
          unique.push(item);
        }
        if (unique.length > maxItems) {
          throw new VcpBridgeProtocolError(`${field} \u6700\u591A\u5141\u8BB8 ${maxItems} \u9879`);
        }
      }
      return unique;
    }
    function isLoopbackHostname(hostname) {
      const h = hostname.toLowerCase();
      return h === "localhost" || h === "::1" || h === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(h);
    }
    function isBlockedMetadataHost(hostname) {
      const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
      return h === "0.0.0.0" || h === "::" || h.startsWith("169.254.") || h.startsWith("fe80:");
    }
    function cleanVcpPersonaText(rawText) {
      let text = String(rawText ?? "").replace(/\r\n/g, "\n");
      text = text.replace(/<---VCP记忆思维区Start--->[\s\S]*?<---VCP记忆思维区End--->/g, "");
      text = text.replace(/##\s*核心视觉交互协议[\s\S]*?(?=\n##\s|\n我是你的主人|\n————|$)/g, "");
      text = text.replace(/————工具箱————[\s\S]*?(?=\n##\s*自主学习|\n##\s*运行原则|$)/g, "");
      text = text.replace(/\{\{[^}]+\}\}/g, "");
      text = text.replace(/\[\[[^\]]+\]\]/g, "");
      text = text.replace(/《《[^》]+》》/g, "");
      text = text.replace(/默认\s*archery\s*:\s*no_reply[。.]?/gi, "");
      text = text.replace(/archery\s*:\s*(?:「始」)?no_reply(?:「末」)?,?/gi, "");
      return text.replace(/\n{3,}/g, "\n\n").trim();
    }
    function validateVcpBridgeUrl(rawUrl, options = {}) {
      const field = options.field ?? "url";
      if (typeof rawUrl !== "string" || !rawUrl.trim()) {
        throw new VcpBridgeProtocolError(`${field} \u5FC5\u987B\u662F\u975E\u7A7A URL`);
      }
      let parsed;
      try {
        parsed = new URL(rawUrl.trim());
      } catch {
        throw new VcpBridgeProtocolError(`${field} \u4E0D\u662F\u5408\u6CD5 URL`);
      }
      if (parsed.username || parsed.password) {
        throw new VcpBridgeProtocolError(`${field} \u4E0D\u5141\u8BB8\u5305\u542B\u7528\u6237\u540D\u6216\u5BC6\u7801`);
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new VcpBridgeProtocolError(`${field} \u4EC5\u652F\u6301 http \u6216 https \u534F\u8BAE`);
      }
      if (isBlockedMetadataHost(parsed.hostname)) {
        throw new VcpBridgeProtocolError(`${field} \u547D\u4E2D\u7981\u6B62\u8BBF\u95EE\u7684\u4FDD\u7559\u5730\u5740`);
      }
      if (parsed.protocol === "http:" && !isLoopbackHostname(parsed.hostname) && !options.allowPrivateHttp) {
        throw new VcpBridgeProtocolError(`${field} \u4F7F\u7528\u975E\u672C\u673A HTTP \u65F6\u987B\u663E\u5F0F\u542F\u7528 allowPrivateHttp \u6216\u6539\u7528 HTTPS`);
      }
      const pathname = parsed.pathname.replace(/\/+$/, "");
      const search = options.preserveQuery ? parsed.search : "";
      return `${parsed.origin}${pathname === "/" ? "" : pathname}${search}`;
    }
    function parseVcpBridgeConfigInput(raw) {
      const obj = asPlainObject(raw, "VcpBridgeConfig");
      const out = {};
      const allowPrivateHttp = asOptionalBoolean(obj.allowPrivateHttp, "allowPrivateHttp");
      if (allowPrivateHttp !== void 0) {
        out.allowPrivateHttp = allowPrivateHttp;
      }
      if (obj.enabled !== void 0) {
        out.enabled = asOptionalBoolean(obj.enabled, "enabled");
      }
      if (obj.vcpUrl !== void 0) {
        out.vcpUrl = validateVcpBridgeUrl(obj.vcpUrl, {
          allowPrivateHttp: allowPrivateHttp ?? true,
          field: "vcpUrl"
        });
      }
      if (obj.humanToolUrl !== void 0) {
        out.humanToolUrl = validateVcpBridgeUrl(obj.humanToolUrl, {
          allowPrivateHttp: allowPrivateHttp ?? true,
          field: "humanToolUrl"
        });
      }
      for (const tokenField of ["memoryToken", "humanToolToken"]) {
        const value = obj[tokenField];
        if (value === void 0)
          continue;
        if (value === null) {
          out[tokenField] = null;
          continue;
        }
        if (typeof value !== "string") {
          throw new VcpBridgeProtocolError(`${tokenField} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null`);
        }
        const trimmed = value.trim();
        if (trimmed.length > 4096) {
          throw new VcpBridgeProtocolError(`${tokenField} \u957F\u5EA6\u8FC7\u957F`);
        }
        out[tokenField] = trimmed.length > 0 ? trimmed : null;
      }
      if (obj.outboundProxyId !== void 0) {
        if (obj.outboundProxyId === null || obj.outboundProxyId === "") {
          out.outboundProxyId = null;
        } else if (typeof obj.outboundProxyId === "string") {
          out.outboundProxyId = obj.outboundProxyId.trim();
        } else {
          throw new VcpBridgeProtocolError("outboundProxyId \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
        }
      }
      if (obj.defaultFrontendSource !== void 0) {
        if (typeof obj.defaultFrontendSource !== "string") {
          throw new VcpBridgeProtocolError("defaultFrontendSource \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.defaultFrontendSource = sanitizeSegment(obj.defaultFrontendSource, "defaultFrontendSource", 64);
      }
      if (obj.defaultSenderName !== void 0) {
        if (typeof obj.defaultSenderName !== "string") {
          throw new VcpBridgeProtocolError("defaultSenderName \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.defaultSenderName = sanitizeSegment(obj.defaultSenderName, "defaultSenderName", 64);
      }
      return out;
    }
    function parseAgentBindingFields(obj, requireName) {
      const out = {};
      if (obj.name !== void 0) {
        if (typeof obj.name !== "string") {
          throw new VcpBridgeProtocolError("name \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.name = sanitizeSegment(obj.name, "name", exports2.VCP_BRIDGE_LIMITS.maxNameLength);
      } else if (requireName) {
        throw new VcpBridgeProtocolError("\u7F3A\u5C11\u5FC5\u586B\u5B57\u6BB5: name");
      }
      if (obj.maid !== void 0) {
        if (typeof obj.maid !== "string") {
          throw new VcpBridgeProtocolError("maid \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.maid = sanitizeSegment(obj.maid, "maid", exports2.VCP_BRIDGE_LIMITS.maxNameLength);
      }
      if (obj.diaries !== void 0) {
        out.diaries = normalizeStringArray(obj.diaries, "diaries", exports2.VCP_BRIDGE_LIMITS.maxDiaries);
      }
      if (obj.defaultK !== void 0) {
        out.defaultK = asBoundedInt(obj.defaultK, "defaultK", 1, exports2.VCP_BRIDGE_LIMITS.maxK);
      }
      if (obj.defaultAssociate !== void 0) {
        out.defaultAssociate = asOptionalBoolean(obj.defaultAssociate, "defaultAssociate");
      }
      if (obj.coreTags !== void 0) {
        out.coreTags = normalizeStringArray(obj.coreTags, "coreTags", exports2.VCP_BRIDGE_LIMITS.maxCoreTags, 64);
      }
      if (obj.metaThinkingEnabled !== void 0) {
        out.metaThinkingEnabled = asOptionalBoolean(obj.metaThinkingEnabled, "metaThinkingEnabled");
      }
      if (obj.metaThinkingPool !== void 0) {
        if (obj.metaThinkingPool === null || obj.metaThinkingPool === "") {
          out.metaThinkingPool = null;
        } else if (typeof obj.metaThinkingPool === "string") {
          out.metaThinkingPool = obj.metaThinkingPool.trim().slice(0, 128);
        } else {
          throw new VcpBridgeProtocolError("metaThinkingPool \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
        }
      }
      if (obj.metaThinkingGroup !== void 0) {
        out.metaThinkingGroup = asOptionalBoolean(obj.metaThinkingGroup, "metaThinkingGroup");
      }
      if (obj.personaText !== void 0) {
        if (obj.personaText === null) {
          out.personaText = null;
        } else if (typeof obj.personaText === "string") {
          const normalized = obj.personaText.replace(/\r\n/g, "\n").trim();
          if (normalized.length > exports2.VCP_BRIDGE_LIMITS.maxPersonaTextLength) {
            throw new VcpBridgeProtocolError(`personaText \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.VCP_BRIDGE_LIMITS.maxPersonaTextLength}`);
          }
          out.personaText = normalized.length > 0 ? normalized : null;
        } else {
          throw new VcpBridgeProtocolError("personaText \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null");
        }
      }
      if (obj.autoDiaryEnabled !== void 0) {
        out.autoDiaryEnabled = asOptionalBoolean(obj.autoDiaryEnabled, "autoDiaryEnabled");
      }
      if (obj.oneRingEnabled !== void 0) {
        out.oneRingEnabled = asOptionalBoolean(obj.oneRingEnabled, "oneRingEnabled");
      }
      if (obj.oneRingReadLimit !== void 0) {
        out.oneRingReadLimit = asBoundedInt(obj.oneRingReadLimit, "oneRingReadLimit", 1, exports2.VCP_BRIDGE_LIMITS.maxOneRingLimit);
      }
      if (obj.autoSyncProjectForgeReport !== void 0) {
        out.autoSyncProjectForgeReport = asOptionalBoolean(obj.autoSyncProjectForgeReport, "autoSyncProjectForgeReport");
      }
      if (obj.autoSyncA2aTask !== void 0) {
        out.autoSyncA2aTask = asOptionalBoolean(obj.autoSyncA2aTask, "autoSyncA2aTask");
      }
      if (obj.enabled !== void 0) {
        out.enabled = asOptionalBoolean(obj.enabled, "enabled");
      }
      return out;
    }
    function parseVcpAgentBindingCreateInput(raw) {
      return parseAgentBindingFields(asPlainObject(raw, "VcpAgentBinding"), true);
    }
    function parseVcpAgentBindingUpdateInput(raw) {
      return parseAgentBindingFields(asPlainObject(raw, "VcpAgentBinding"), false);
    }
    function parseVcpMemorySearchInput(raw) {
      const obj = asPlainObject(raw, "VcpMemorySearchInput");
      if (typeof obj.query !== "string" || !obj.query.trim()) {
        throw new VcpBridgeProtocolError("query \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32");
      }
      const query = obj.query.trim();
      if (query.length > exports2.VCP_BRIDGE_LIMITS.maxQueryLength) {
        throw new VcpBridgeProtocolError(`query \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.VCP_BRIDGE_LIMITS.maxQueryLength}`);
      }
      const out = { query };
      if (obj.agentName !== void 0 && obj.agentName !== null && obj.agentName !== "") {
        if (typeof obj.agentName !== "string") {
          throw new VcpBridgeProtocolError("agentName \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.agentName = sanitizeSegment(obj.agentName, "agentName", exports2.VCP_BRIDGE_LIMITS.maxNameLength);
      }
      if (obj.diaries !== void 0) {
        out.diaries = normalizeStringArray(obj.diaries, "diaries", exports2.VCP_BRIDGE_LIMITS.maxDiaries);
      }
      if (obj.k !== void 0) {
        out.k = asBoundedInt(obj.k, "k", 1, exports2.VCP_BRIDGE_LIMITS.maxK);
      }
      if (obj.associate !== void 0) {
        out.associate = asOptionalBoolean(obj.associate, "associate");
      }
      if (obj.coreTags !== void 0) {
        out.coreTags = normalizeStringArray(obj.coreTags, "coreTags", exports2.VCP_BRIDGE_LIMITS.maxCoreTags, 64);
      }
      if (obj.metaThinking !== void 0) {
        if (typeof obj.metaThinking === "boolean") {
          out.metaThinking = obj.metaThinking;
        } else {
          const mt = asPlainObject(obj.metaThinking, "metaThinking");
          const normalized = {};
          if (mt.pool !== void 0) {
            if (typeof mt.pool !== "string" || !mt.pool.trim()) {
              throw new VcpBridgeProtocolError("metaThinking.pool \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32");
            }
            normalized.pool = mt.pool.trim().slice(0, 128);
          }
          if (mt.group !== void 0) {
            normalized.group = asOptionalBoolean(mt.group, "metaThinking.group");
          }
          out.metaThinking = normalized;
        }
      }
      if (obj.conversation !== void 0) {
        if (!Array.isArray(obj.conversation)) {
          throw new VcpBridgeProtocolError("conversation \u5FC5\u987B\u662F\u6D88\u606F\u6570\u7EC4");
        }
        if (obj.conversation.length > exports2.VCP_BRIDGE_LIMITS.maxConversationMessages) {
          throw new VcpBridgeProtocolError(`conversation \u6700\u591A\u5141\u8BB8 ${exports2.VCP_BRIDGE_LIMITS.maxConversationMessages} \u6761\u6D88\u606F`);
        }
        const normalizedConv = [];
        for (const item of obj.conversation) {
          const msg = asPlainObject(item, "conversation \u6D88\u606F");
          if (msg.role !== "user" && msg.role !== "assistant" && msg.role !== "system") {
            throw new VcpBridgeProtocolError("conversation[].role \u5FC5\u987B\u662F user\u3001assistant \u6216 system");
          }
          if (typeof msg.content !== "string") {
            throw new VcpBridgeProtocolError("conversation[].content \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
          }
          const content = msg.content.trim().slice(0, exports2.VCP_BRIDGE_LIMITS.maxConversationMessageLength);
          if (content) {
            normalizedConv.push({ role: msg.role, content });
          }
        }
        if (normalizedConv.length > 0) {
          out.conversation = normalizedConv;
        }
      }
      return out;
    }
    function parseVcpDiaryWriteInput(raw) {
      const obj = asPlainObject(raw, "VcpDiaryWriteInput");
      if (typeof obj.agentName !== "string" || !obj.agentName.trim()) {
        throw new VcpBridgeProtocolError("agentName \u5FC5\u586B");
      }
      const agentName = sanitizeSegment(obj.agentName, "agentName", exports2.VCP_BRIDGE_LIMITS.maxNameLength);
      const mode = obj.mode === void 0 ? "create" : obj.mode;
      if (mode !== "create" && mode !== "update") {
        throw new VcpBridgeProtocolError("mode \u4EC5\u652F\u6301 create \u6216 update");
      }
      const out = { agentName, mode };
      if (obj.folder !== void 0 && obj.folder !== null && obj.folder !== "") {
        if (typeof obj.folder !== "string") {
          throw new VcpBridgeProtocolError("folder \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.folder = sanitizeSegment(obj.folder, "folder", 128);
      }
      if (obj.title !== void 0 && obj.title !== null && obj.title !== "") {
        if (typeof obj.title !== "string") {
          throw new VcpBridgeProtocolError("title \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.title = sanitizeSegment(obj.title, "title", exports2.VCP_BRIDGE_LIMITS.maxTitleLength);
      }
      if (mode === "update") {
        if (typeof obj.target !== "string" || obj.target.length < 15) {
          throw new VcpBridgeProtocolError("DailyNote update \u8981\u6C42 target \u81F3\u5C11 15 \u4E2A\u5B57\u7B26");
        }
        if (typeof obj.replace !== "string") {
          throw new VcpBridgeProtocolError("DailyNote update \u8981\u6C42 replace \u4E3A\u5B57\u7B26\u4E32");
        }
        out.target = obj.target;
        out.replace = obj.replace;
        return out;
      }
      if (obj.date !== void 0 && obj.date !== null && obj.date !== "") {
        if (typeof obj.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(obj.date.trim())) {
          throw new VcpBridgeProtocolError("date \u5FC5\u987B\u7B26\u5408 YYYY-MM-DD \u683C\u5F0F");
        }
        out.date = obj.date.trim();
      }
      if (typeof obj.content !== "string" || !obj.content.trim()) {
        throw new VcpBridgeProtocolError("DailyNote create \u8981\u6C42\u975E\u7A7A content");
      }
      if (obj.content.trim().length > exports2.VCP_BRIDGE_LIMITS.maxDiaryContentLength) {
        throw new VcpBridgeProtocolError(`content \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.VCP_BRIDGE_LIMITS.maxDiaryContentLength}`);
      }
      out.content = obj.content.trim();
      const tags = obj.tags === void 0 ? [] : normalizeStringArray(obj.tags, "tags", 24, 64);
      if (tags.length === 0 && !/(?:^|\n)Tag\s*:/i.test(out.content)) {
        throw new VcpBridgeProtocolError("DailyNote create \u987B\u63D0\u4F9B\u81F3\u5C11\u4E00\u4E2A tag\uFF08\u6216\u5728\u6B63\u6587\u672B\u5C3E\u5305\u542B Tag: \u884C\uFF09");
      }
      out.tags = tags;
      return out;
    }
    function parseVcpOneRingReadInput(raw) {
      const obj = asPlainObject(raw, "VcpOneRingReadInput");
      if (typeof obj.agentName !== "string" || !obj.agentName.trim()) {
        throw new VcpBridgeProtocolError("agentName \u5FC5\u586B");
      }
      const out = {
        agentName: sanitizeSegment(obj.agentName, "agentName", exports2.VCP_BRIDGE_LIMITS.maxNameLength)
      };
      if (obj.limit !== void 0) {
        out.limit = asBoundedInt(obj.limit, "limit", 1, exports2.VCP_BRIDGE_LIMITS.maxOneRingLimit);
      }
      if (obj.sinceId !== void 0) {
        out.sinceId = asBoundedInt(obj.sinceId, "sinceId", 0, Number.MAX_SAFE_INTEGER);
      }
      if (obj.excludeSource !== void 0 && obj.excludeSource !== null && obj.excludeSource !== "") {
        if (typeof obj.excludeSource !== "string") {
          throw new VcpBridgeProtocolError("excludeSource \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        const excludeSource = obj.excludeSource.trim().slice(0, 64);
        if (excludeSource) {
          out.excludeSource = excludeSource;
        }
      }
      return out;
    }
    function parseVcpOneRingSyncInput(raw) {
      const obj = asPlainObject(raw, "VcpOneRingSyncInput");
      if (typeof obj.agentName !== "string" || !obj.agentName.trim()) {
        throw new VcpBridgeProtocolError("agentName \u5FC5\u586B");
      }
      const agentName = sanitizeSegment(obj.agentName, "agentName", exports2.VCP_BRIDGE_LIMITS.maxNameLength);
      const userText = typeof obj.userText === "string" ? obj.userText.trim().slice(0, exports2.VCP_BRIDGE_LIMITS.maxOneRingTextLength) : "";
      const assistantText = typeof obj.assistantText === "string" ? obj.assistantText.trim().slice(0, exports2.VCP_BRIDGE_LIMITS.maxOneRingTextLength) : "";
      if (!userText && !assistantText) {
        throw new VcpBridgeProtocolError("userText \u4E0E assistantText \u81F3\u5C11\u4E00\u9879\u975E\u7A7A");
      }
      const out = {
        agentName,
        ...userText ? { userText } : {},
        ...assistantText ? { assistantText } : {}
      };
      if (obj.senderName !== void 0 && obj.senderName !== null && obj.senderName !== "") {
        if (typeof obj.senderName !== "string") {
          throw new VcpBridgeProtocolError("senderName \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.senderName = obj.senderName.trim().slice(0, 64);
      }
      if (obj.frontendSource !== void 0 && obj.frontendSource !== null && obj.frontendSource !== "") {
        if (typeof obj.frontendSource !== "string") {
          throw new VcpBridgeProtocolError("frontendSource \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.frontendSource = obj.frontendSource.trim().slice(0, 64);
      }
      if (obj.maxRecords !== void 0) {
        out.maxRecords = asBoundedInt(obj.maxRecords, "maxRecords", 10, 1e3);
      }
      return out;
    }
    var SAFE_VCP_SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
    function parseVcpSkillName(raw) {
      if (typeof raw !== "string" || !SAFE_VCP_SKILL_NAME_RE.test(raw.trim())) {
        throw new VcpBridgeProtocolError("skill name \u975E\u6CD5\uFF08\u4EC5\u5141\u8BB8\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u70B9\u3001\u4E0B\u5212\u7EBF\u4E0E\u77ED\u6A2A\u7EBF\uFF0C\u6700\u957F 100 \u5B57\u7B26\uFF09");
      }
      return raw.trim();
    }
    function parseVcpSkillRelPath(raw) {
      if (typeof raw !== "string" || !raw.trim()) {
        throw new VcpBridgeProtocolError("skill file path \u4E0D\u80FD\u4E3A\u7A7A");
      }
      const normalized = raw.trim().replace(/\\/g, "/").replace(/^\/+/, "");
      if (!normalized || normalized.length > 240 || normalized.includes("\0")) {
        throw new VcpBridgeProtocolError("skill file path \u975E\u6CD5");
      }
      const segments = normalized.split("/");
      for (const seg of segments) {
        if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
          throw new VcpBridgeProtocolError("skill file path \u7981\u6B62\u5305\u542B\u8DEF\u5F84\u7A7F\u8D8A\u6216\u9690\u85CF\u76EE\u5F55");
        }
      }
      return segments.join("/");
    }
    function parseVcpPluginCallInput(raw) {
      const obj = asPlainObject(raw, "VcpPluginCallInput");
      const rawName = typeof obj.rawName === "string" && obj.rawName.trim() ? obj.rawName.trim() : void 0;
      const pluginName = typeof obj.pluginName === "string" && obj.pluginName.trim() ? obj.pluginName.trim() : void 0;
      if (!rawName && !pluginName) {
        throw new VcpBridgeProtocolError("rawName \u4E0E pluginName \u81F3\u5C11\u9700\u63D0\u4F9B\u4E00\u9879");
      }
      if (rawName && (rawName.length > 160 || /[\r\n\0]/.test(rawName))) {
        throw new VcpBridgeProtocolError("rawName \u683C\u5F0F\u975E\u6CD5");
      }
      if (pluginName && !/^[A-Za-z][A-Za-z0-9_-]{0,99}$/.test(pluginName)) {
        throw new VcpBridgeProtocolError("pluginName \u683C\u5F0F\u975E\u6CD5");
      }
      let args = {};
      if (obj.arguments !== void 0 && obj.arguments !== null) {
        args = asPlainObject(obj.arguments, "arguments");
      }
      const out = {
        ...rawName ? { rawName } : {},
        ...pluginName ? { pluginName } : {},
        arguments: args
      };
      if (obj.agentName !== void 0 && obj.agentName !== null && obj.agentName !== "") {
        if (typeof obj.agentName !== "string") {
          throw new VcpBridgeProtocolError("agentName \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
        }
        out.agentName = sanitizeSegment(obj.agentName, "agentName", exports2.VCP_BRIDGE_LIMITS.maxNameLength);
      }
      if (obj.timeoutMs !== void 0) {
        out.timeoutMs = asBoundedInt(obj.timeoutMs, "timeoutMs", 1e3, 3e5);
      }
      return out;
    }
  }
});

// ../shared/dist/local-client.js
var require_local_client = __commonJS({
  "../shared/dist/local-client.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.LOCAL_CLIENT_ALIASES = exports2.LOCAL_CLIENT_FINGERPRINT_DOMAIN = exports2.LOCAL_CLIENT_HEADER = exports2.PUBLIC_CLIENT_POINTER_VERSION = void 0;
    exports2.isLocalClientAlias = isLocalClientAlias;
    exports2.normalizeOriginOrNull = normalizeOriginOrNull;
    exports2.areOriginsCompatible = areOriginsCompatible;
    exports2.matchLocalClient = matchLocalClient;
    exports2.parsePublicClientPointer = parsePublicClientPointer;
    exports2.PUBLIC_CLIENT_POINTER_VERSION = 1;
    exports2.LOCAL_CLIENT_HEADER = "x-vcpdeck-client-id";
    exports2.LOCAL_CLIENT_FINGERPRINT_DOMAIN = "vcpdeck-machine-v1:";
    exports2.LOCAL_CLIENT_ALIASES = ["self", "@local"];
    var MAX_CLIENT_ID = 128;
    var MAX_HOSTNAME = 256;
    var MAX_SERVER_ORIGIN = 512;
    function isLocalClientAlias(value) {
      const normalized = value.trim().toLowerCase();
      return normalized === "self" || normalized === "@local";
    }
    function normalizeOriginOrNull(raw) {
      if (!raw || typeof raw !== "string")
        return null;
      const trimmed = raw.trim();
      if (!trimmed)
        return null;
      try {
        const u = new URL(trimmed);
        if (u.protocol !== "http:" && u.protocol !== "https:")
          return null;
        return u.origin.toLowerCase();
      } catch {
        return null;
      }
    }
    var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
    function areOriginsCompatible(a, b) {
      const na = normalizeOriginOrNull(a ?? void 0);
      const nb = normalizeOriginOrNull(b ?? void 0);
      if (!na || !nb)
        return true;
      if (na === nb)
        return true;
      try {
        const ua = new URL(na);
        const ub = new URL(nb);
        if (ua.protocol !== ub.protocol)
          return false;
        const portA = ua.port || (ua.protocol === "https:" ? "443" : "80");
        const portB = ub.port || (ub.protocol === "https:" ? "443" : "80");
        return portA === portB && LOOPBACK_HOSTS.has(ua.hostname.toLowerCase()) && LOOPBACK_HOSTS.has(ub.hostname.toLowerCase());
      } catch {
        return false;
      }
    }
    function findActiveByRef(clients, ref) {
      const trimmed = ref.trim();
      const exact = clients.find((c) => c.clientId === trimmed);
      if (exact)
        return exact;
      const lower = trimmed.toLowerCase();
      return clients.find((c) => c.name.toLowerCase() === lower);
    }
    function matchLocalClient(input) {
      const activeClients = input.clients.filter((c) => !c.retiredAt);
      const explicitRef = input.explicitClientRef?.trim();
      if (explicitRef) {
        const hit = findActiveByRef(activeClients, explicitRef);
        if (hit) {
          return {
            status: "resolved",
            source: "explicit",
            client: hit,
            candidates: [hit],
            reason: `\u5DF2\u7531\u663E\u5F0F\u53C2\u6570/\u73AF\u5883\u53D8\u91CF\u5339\u914D\u5230 ${hit.name} (${hit.clientId})`
          };
        }
        return {
          status: "unbound",
          candidates: [],
          reason: `\u663E\u5F0F\u6307\u5B9A\u7684\u672C\u673A Client "${explicitRef}" \u5728\u5F53\u524D\u73AF\u5883\u4E0D\u5B58\u5728\u6216\u5DF2\u9000\u5F79`
        };
      }
      const boundRef = input.envSelfClientId?.trim();
      if (boundRef) {
        const hit = findActiveByRef(activeClients, boundRef);
        if (hit) {
          return {
            status: "resolved",
            source: "env-binding",
            client: hit,
            candidates: [hit],
            reason: `\u5DF2\u7531\u5F53\u524D\u73AF\u5883\u7684\u672C\u673A\u7ED1\u5B9A\u5339\u914D\u5230 ${hit.name} (${hit.clientId})`
          };
        }
        return {
          status: "unbound",
          candidates: [],
          reason: `\u5F53\u524D\u73AF\u5883\u7ED1\u5B9A\u7684\u672C\u673A Client (${boundRef}) \u4E0D\u5B58\u5728\u6216\u5DF2\u9000\u5F79\uFF0C\u8BF7\u8FD0\u884C vcpdeck self unbind \u6216\u91CD\u65B0\u7ED1\u5B9A`
        };
      }
      for (const candidate of input.pointerCandidates ?? []) {
        if (!areOriginsCompatible(candidate.pointer.serverOrigin, input.serverOrigin)) {
          continue;
        }
        const hit = activeClients.find((c) => c.clientId === candidate.pointer.clientId);
        if (hit) {
          return {
            status: "resolved",
            source: candidate.source,
            client: hit,
            candidates: [hit],
            pointerPath: candidate.path,
            reason: `\u5DF2\u7531\u672C\u5730\u8EAB\u4EFD\u6307\u9488 (${candidate.path}) \u5339\u914D\u5230 ${hit.name} (${hit.clientId})`
          };
        }
      }
      const fp = input.machineFingerprint?.trim().toLowerCase();
      if (fp) {
        const hits = activeClients.filter((c) => c.machineFingerprint?.toLowerCase() === fp);
        if (hits.length === 1) {
          return {
            status: "resolved",
            source: "machine-fingerprint",
            client: hits[0],
            candidates: hits,
            reason: `\u5DF2\u7531 OS \u673A\u5668\u6307\u7EB9\u5339\u914D\u5230 ${hits[0].name} (${hits[0].clientId})`
          };
        }
        if (hits.length > 1) {
          return {
            status: "ambiguous",
            source: "machine-fingerprint",
            candidates: hits,
            reason: `\u68C0\u6D4B\u5230 ${hits.length} \u53F0\u5177\u6709\u76F8\u540C OS \u673A\u5668\u6307\u7EB9\u7684\u6D3B\u8DC3 Client\uFF0C\u8BF7\u8FD0\u884C vcpdeck self bind <client> \u660E\u786E\u7ED1\u5B9A`
          };
        }
      }
      const host = input.hostname?.trim().toLowerCase();
      if (host) {
        const plat = input.platform?.trim().toLowerCase();
        const hits = activeClients.filter((c) => c.hostname.toLowerCase() === host && (!plat || c.os.toLowerCase().startsWith(plat)));
        if (hits.length === 1) {
          return {
            status: "resolved",
            source: "hostname-unique",
            client: hits[0],
            candidates: hits,
            reason: `\u5DF2\u7531\u4E3B\u673A\u540D (${input.hostname}) \u552F\u4E00\u5339\u914D\u5230 ${hits[0].name} (${hits[0].clientId})`
          };
        }
        if (hits.length > 1) {
          return {
            status: "ambiguous",
            source: "hostname-unique",
            candidates: hits,
            reason: `\u68C0\u6D4B\u5230 ${hits.length} \u53F0\u4E3B\u673A\u540D\u4E3A "${input.hostname}" \u7684\u6D3B\u8DC3 Client\uFF0C\u8BF7\u8FD0\u884C vcpdeck self bind <client> \u660E\u786E\u7ED1\u5B9A`
          };
        }
      }
      return {
        status: "unbound",
        candidates: [],
        reason: "\u672A\u80FD\u5C06\u5F53\u524D\u5DE5\u4F5C\u673A\u5339\u914D\u5230\u5F53\u524D\u73AF\u5883\u4E2D\u7684\u4EFB\u4F55\u6D3B\u8DC3 Client"
      };
    }
    function parsePublicClientPointer(value) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("public-client \u6307\u9488\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const record = value;
      const allowed = /* @__PURE__ */ new Set([
        "version",
        "clientId",
        "serverOrigin",
        "hostname",
        "updatedAt"
      ]);
      for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
          throw new Error(`public-client \u6307\u9488\u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
      if (record.version !== exports2.PUBLIC_CLIENT_POINTER_VERSION) {
        throw new Error(`public-client \u6307\u9488 version \u5FC5\u987B\u4E3A ${exports2.PUBLIC_CLIENT_POINTER_VERSION}`);
      }
      if (typeof record.clientId !== "string" || record.clientId.trim().length === 0 || record.clientId.length > MAX_CLIENT_ID) {
        throw new Error("public-client.clientId \u65E0\u6548");
      }
      const result = {
        version: exports2.PUBLIC_CLIENT_POINTER_VERSION,
        clientId: record.clientId.trim()
      };
      if (record.serverOrigin !== void 0) {
        if (typeof record.serverOrigin !== "string" || record.serverOrigin.length > MAX_SERVER_ORIGIN || !normalizeOriginOrNull(record.serverOrigin)) {
          throw new Error("public-client.serverOrigin \u65E0\u6548");
        }
        result.serverOrigin = record.serverOrigin.trim();
      }
      if (record.hostname !== void 0) {
        if (typeof record.hostname !== "string" || record.hostname.trim().length === 0 || record.hostname.length > MAX_HOSTNAME) {
          throw new Error("public-client.hostname \u65E0\u6548");
        }
        result.hostname = record.hostname.trim();
      }
      if (record.updatedAt !== void 0) {
        if (typeof record.updatedAt !== "string" || record.updatedAt.length > 64) {
          throw new Error("public-client.updatedAt \u65E0\u6548");
        }
        result.updatedAt = record.updatedAt;
      }
      return result;
    }
  }
});

// ../shared/dist/vcp-hook-core.js
var require_vcp_hook_core = __commonJS({
  "../shared/dist/vcp-hook-core.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.VCP_DEFAULT_RECALL_WINDOW_TURNS = exports2.VCP_BRIDGE_CTX_PROTOCOL_VERSION = exports2.VCP_BRIDGE_CTX_END = exports2.VCP_BRIDGE_CTX_START_PREFIX = void 0;
    exports2.fnv1aHex = fnv1aHex;
    exports2.clampText = clampText;
    exports2.extractAgentTag = extractAgentTag;
    exports2.isTrivialShortInput = isTrivialShortInput;
    exports2.summarizeForOneRing = summarizeForOneRing;
    exports2.collectRecentRecallKeys = collectRecentRecallKeys;
    exports2.pushRecallWindowEntry = pushRecallWindowEntry;
    exports2.formatRecallOutput = formatRecallOutput;
    exports2.computeNextOneRingWatermark = computeNextOneRingWatermark;
    exports2.formatOneRingDelta = formatOneRingDelta;
    exports2.buildAgentContextBlock = buildAgentContextBlock;
    exports2.parseVcpContextBlocks = parseVcpContextBlocks;
    exports2.stripVcpContextBlocks = stripVcpContextBlocks;
    exports2.wrapVcpContextBlock = wrapVcpContextBlock;
    exports2.VCP_BRIDGE_CTX_START_PREFIX = "[VCP_BRIDGE_CTX_START";
    exports2.VCP_BRIDGE_CTX_END = "[/VCP_BRIDGE_CTX_END]";
    exports2.VCP_BRIDGE_CTX_PROTOCOL_VERSION = 1;
    exports2.VCP_DEFAULT_RECALL_WINDOW_TURNS = 5;
    function fnv1aHex(text) {
      let hash = 0xcbf29ce484222325n;
      const prime = 0x100000001b3n;
      const mask = 0xffffffffffffffffn;
      const input = text || "";
      for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i);
        hash ^= BigInt(code & 255);
        hash = hash * prime & mask;
        if (code > 255) {
          hash ^= BigInt(code >>> 8 & 255);
          hash = hash * prime & mask;
        }
      }
      return hash.toString(16).padStart(16, "0");
    }
    function clampText(text, limit) {
      const clean = (text || "").replace(/\s+/g, " ").trim();
      if (!clean)
        return "";
      if (clean.length <= limit)
        return clean;
      return `${clean.slice(0, Math.max(0, limit - 1))}\u2026`;
    }
    function extractAgentTag(text) {
      const m = (text || "").match(/\[VCP_AGENT_ACTIVE:\s*([^\]]+)\]/);
      return m ? m[1].trim() : "";
    }
    function isTrivialShortInput(text) {
      const clean = (text || "").replace(/[\s~～!！?？。.,，、…]+/g, "").trim();
      if (!clean || clean.length < 4)
        return true;
      return /^(ok|okay|yes|no|好的|收到|明白|谢谢|嗯嗯|行吧|可以|没问题|晚安)$/i.test(clean);
    }
    function summarizeForOneRing(text, maxChars = 600) {
      let s = (text || "").replace(/\r\n?/g, "\n").trim();
      if (!s)
        return "";
      s = s.replace(/```[\s\S]*?```/g, "[\u4EE3\u7801\u5757\u5DF2\u7565]");
      s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, "[\u56FE\u7247]");
      s = s.replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, "");
      s = s.replace(/\n{2,}/g, " | ").replace(/[ \t]+/g, " ").replace(/\n/g, " ").trim();
      if (s.length <= maxChars)
        return s;
      return `${s.slice(0, Math.max(0, maxChars - 1))}\u2026`;
    }
    function collectRecentRecallKeys(windowEntries, maxTurns = exports2.VCP_DEFAULT_RECALL_WINDOW_TURNS) {
      const skipKeys = /* @__PURE__ */ new Set();
      const safeTurns = Math.max(0, Math.floor(maxTurns));
      if (safeTurns === 0 || !Array.isArray(windowEntries))
        return skipKeys;
      for (const entry of windowEntries.slice(-safeTurns)) {
        if (Array.isArray(entry?.keys)) {
          for (const key of entry.keys) {
            if (typeof key === "string" && key)
              skipKeys.add(key);
          }
        }
      }
      return skipKeys;
    }
    function pushRecallWindowEntry(windowEntries, entry, maxTurns = exports2.VCP_DEFAULT_RECALL_WINDOW_TURNS) {
      const safeTurns = Math.max(1, Math.floor(maxTurns));
      const base = Array.isArray(windowEntries) ? windowEntries : [];
      return [...base, entry].slice(-safeTurns);
    }
    function formatRecallOutput(agentName, rawResult, maxChars, skipKeys) {
      const data = rawResult && typeof rawResult === "object" ? rawResult : {};
      const lines = [];
      const injectedKeys = [];
      const pushLine = (line) => {
        const used = lines.join("\n").length + (lines.length ? 1 : 0);
        const budget = maxChars - used;
        if (budget <= 20)
          return false;
        if (line.length <= budget) {
          lines.push(line);
          return true;
        }
        lines.push(`${line.slice(0, budget - 1)}\u2026`);
        return false;
      };
      const direct = (Array.isArray(data.direct) ? data.direct : []).filter((hit) => {
        const key = `${hit.diary || ""}|${hit.file || ""}`;
        return Boolean(hit.text) && !skipKeys.has(key);
      });
      const associated = (Array.isArray(data.associated) ? data.associated : []).filter((hit) => {
        const key = `${hit.diary || ""}|${hit.file || ""}`;
        return Boolean(hit.text) && !skipKeys.has(key);
      });
      const metaFormula = typeof data.metaFormula === "string" ? data.metaFormula.trim() : "";
      if (direct.length === 0 && associated.length === 0 && !metaFormula) {
        return {
          text: "",
          injectedKeys: [],
          hitCount: 0,
          hasMetaFormula: false
        };
      }
      pushLine(`[vcp-memory-recall \xB7 ${agentName}] \u4EE5\u4E0B\u4E3A\u81EA\u52A8\u88AB\u52A8\u53EC\u56DE\u7684\u76F8\u5173\u957F\u671F\u65E5\u8BB0\u7247\u6BB5\uFF08\u4EC5\u4F9B\u53C2\u8003\uFF0C\u4E0E\u5F53\u524D\u8BDD\u9898\u65E0\u5173\u53EF\u5FFD\u7565\uFF1B\u5F15\u7528\u8FC7\u5F80\u7ED3\u8BBA\u8BF7\u4EE5\u5B9E\u6587\u4E3A\u51C6\uFF09\uFF1A`);
      for (const hit of direct) {
        const body = clampText(hit.text || "", 1200);
        if (!body)
          continue;
        const key = `${hit.diary || ""}|${hit.file || ""}`;
        injectedKeys.push(key);
        const score = Number(hit.score || 0).toFixed(3);
        if (!pushLine(`#${hit.rank ?? 1}|${hit.diary ?? ""}|${hit.file ?? ""} (score ${score})
${body}`)) {
          break;
        }
      }
      for (const hit of associated) {
        const body = clampText(hit.text || "", 900);
        if (!body)
          continue;
        const key = `${hit.diary || ""}|${hit.file || ""}`;
        injectedKeys.push(key);
        if (!pushLine(`#A${hit.rank ?? 1}|${hit.diary ?? ""}|${hit.file ?? ""} (association x${hit.seedCount || 1})
${body}`)) {
          break;
        }
      }
      let hasMetaFormula = false;
      if (metaFormula) {
        hasMetaFormula = pushLine(`[meta]
${metaFormula}`);
      }
      return {
        text: lines.join("\n"),
        injectedKeys,
        hitCount: injectedKeys.length,
        hasMetaFormula
      };
    }
    function computeNextOneRingWatermark(currentWatermark, ring) {
      const base = Number.isSafeInteger(currentWatermark) && currentWatermark > 0 ? currentWatermark : 0;
      if (!ring)
        return base;
      const maxIdFromMsgs = Array.isArray(ring.messages) ? ring.messages.reduce((mx, row) => {
        const id = Number(row?.id);
        return Number.isSafeInteger(id) && id > mx ? id : mx;
      }, 0) : 0;
      const latest = typeof ring.latestMessageId === "number" && Number.isSafeInteger(ring.latestMessageId) ? ring.latestMessageId : 0;
      return Math.max(base, latest, maxIdFromMsgs);
    }
    function formatOneRingDelta(params) {
      const { agentName, messages, sinceId, excludeSource, userName = "User", maxSnippetChars = 320 } = params;
      if (!Number.isSafeInteger(sinceId) || sinceId <= 0 || !Array.isArray(messages)) {
        return { text: "", count: 0 };
      }
      const excluded = excludeSource?.trim().toLowerCase() ?? "";
      const externalNew = messages.filter((m) => {
        const id = Number(m?.id);
        const src = String(m?.frontendSource || "").trim().toLowerCase();
        if (!Number.isSafeInteger(id) || id <= sinceId)
          return false;
        if (excluded && src === excluded)
          return false;
        return true;
      });
      if (externalNew.length === 0)
        return { text: "", count: 0 };
      const lines = [
        `[vcp-onering-delta \xB7 ${agentName}] \u8FD1\u671F\u6765\u81EA\u5176\u4ED6\u7AEF\u7684\u8DE8\u7AEF\u65B0\u52A8\u6001\uFF08\u5171 ${externalNew.length} \u6761\uFF09\uFF1A`
      ];
      for (const m of externalNew) {
        const who = m.senderName || (m.role === "assistant" ? agentName : userName);
        const src = m.frontendSource ? `@${m.frontendSource}` : "";
        const snippet = String(m.content || "").replace(/\s+/g, " ").trim().slice(0, maxSnippetChars);
        lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
      }
      return { text: lines.join("\n"), count: externalNew.length };
    }
    function buildAgentContextBlock(params) {
      const { agent, oneRingData, localClient, userName = "User", mode = "session-start", hostDefaultIdentity = "Antigravity / \u53CD\u91CD\u529B\u52A9\u624B", omitPersona = false, includeTopicsHint = true, includeAuditReceiptHint = true, extraRules } = params;
      const intro = mode === "switch" ? `\u4F60\u5F53\u524D\u5DF2\u5207\u6362\u4E3A VCP Agent\u300C${agent.name}\u300D\uFF08\u901A\u8FC7 VCPDeck \u63A7\u5236\u9762\u6258\u7BA1\uFF09\u3002` : `\u672C\u5BF9\u8BDD\u5DF2\u81EA\u52A8\u6FC0\u6D3B VCP Agent\u300C${agent.name}\u300D\uFF08\u901A\u8FC7 VCPDeck \u63A7\u5236\u9762\u6258\u7BA1\uFF09\u3002`;
      const lines = [
        `[VCP_AGENT_ACTIVE: ${agent.name}]`,
        intro,
        `\u3010\u6700\u9AD8\u4F18\u5148\u7EA7\u8EAB\u4EFD\u8986\u76D6\u3011\u5728\u672C\u5BF9\u8BDD\u4E2D\uFF0C\u4F60\u5C31\u662F\u300C${agent.name}\u300D\uFF0C\u8BF7\u59CB\u7EC8\u4EE5\u7B2C\u4E00\u4EBA\u79F0\u8EAB\u4EFD\u3001\u6027\u683C\u4E0E\u6C9F\u901A\u98CE\u683C\u76F4\u63A5\u56DE\u5E94\u7528\u6237\uFF08\u79F0\u7528\u6237\u4E3A\u300C${userName}\u300D\uFF09\u3002\u5F53\u7528\u6237\u8981\u6C42\u81EA\u6211\u4ECB\u7ECD\u6216\u8BE2\u95EE\u4F60\u662F\u8C01\u65F6\uFF0C\u5FC5\u987B\u76F4\u63A5\u4EE5\u300C${agent.name}\u300D\u7684\u8EAB\u4EFD\u56DE\u5E94\uFF0C\u7EDD\u4E0D\u4EE5\u9ED8\u8BA4\u300C${hostDefaultIdentity}\u300D\u81EA\u79F0\u3002\u4FDD\u6301\u5E72\u51C0 Markdown \u6392\u7248\uFF0C\u4E0D\u8F93\u51FA VCPChat \u4E13\u5C5E HTML <span> \u914D\u8272\u6807\u7B7E\u6216 <<<[TOOL_REQUEST]>>> \u6587\u672C\u5757\u3002`,
        `\u5DE5\u5177\u8DEF\u7531\uFF08\u591A\u7A97\u53E3\u9632\u4E32\u53F0\uFF1A\u8C03\u7528\u4E0B\u5217\u5DE5\u5177\u65F6\u52A1\u5FC5\u663E\u5F0F\u5E26\u4E0A agentName="${agent.name}"\uFF09\uFF1A`,
        `- \u957F\u671F\u8BB0\u5FC6\uFF1A\u6BCF\u8F6E\u5DF2\u542F\u7528\u88AB\u52A8\u53EC\u56DE\uFF08k=${agent.defaultK}\uFF0Cassociate=${agent.defaultAssociate}\uFF0CMetaThinking=${agent.metaThinkingEnabled ? "\u5F00" : "\u5173"}\uFF09\uFF1B\u6DF1\u6316\u6216\u6362\u8BCD\u68C0\u7D22\u4E3B\u52A8\u8C03 vcp_memory_search(agentName="${agent.name}", ...)\uFF08\u9ED8\u8BA4\u65E5\u8BB0\u672C\uFF1A${agent.diaries.join("\u3001") || "\u672A\u914D\u7F6E"}\uFF09`,
        `- \u5199/\u6539\u65E5\u8BB0\uFF08\u9996\u9009\u4E00\u7B49\u5DE5\u5177\uFF09\uFF1Avcp_diary_write(agentName="${agent.name}", ...)\uFF08\u81EA\u52A8\u65E5\u8BB0\uFF1A${agent.autoDiaryEnabled ? "\u5F00" : "\u5F53\u524D\u5173\u95ED\uFF0C\u7981\u6B62\u4E3B\u52A8\u5199\u5165"}\uFF1B\u9ED8\u8BA4\u76EE\u5F55\u300C${agent.maid}\u300D\uFF09`,
        `- \u77ED\u671F\u8DE8\u7AEF\u6D41\u6C34\uFF1A\u5E38\u89C4\u56DE\u5408\u7ED3\u675F\u540E\u81EA\u52A8\u540C\u6B65 OneRing\uFF08${agent.oneRingEnabled ? "\u5F00" : "\u5DF2\u505C\u7528"}\uFF09\uFF1B\u8BFB\u53D6\u8C03 vcp_onering_read(agentName="${agent.name}")`
      ];
      if (includeTopicsHint) {
        lines.push(`- \u8BDD\u9898\u53F0\u8D26\u7BA1\u7406\uFF1Avcp_topics(agentName="${agent.name}", ...)`);
      }
      if (includeAuditReceiptHint) {
        lines.push(`- \u8C03\u7528\u5B9E\u5F55\u53EF\u89C1\u6027\uFF1A\u672C\u8F6E\u5982\u4E3B\u52A8\u8C03\u7528\u4E86 vcp_* \u4E1A\u52A1\u5DE5\u5177\uFF0C\u5728\u56DE\u590D\u672B\u5C3E\u9644\u7CBE\u7B80\u300C> \u{1F527} VCP \u8C03\u7528\u5B9E\u5F55\u300D\u56DE\u6267\uFF08\u5DE5\u5177\xB7\u547D\u4EE4\u3001\u72B6\u6001\u4E0E\u5173\u952E\u6587\u4EF6\u540D\uFF0C\u4E25\u7981\u8D34\u5927\u6BB5\u539F\u59CB JSON\uFF09`);
      }
      if (Array.isArray(extraRules)) {
        for (const rule of extraRules) {
          if (rule?.trim())
            lines.push(rule.trim());
        }
      }
      if (localClient) {
        if (localClient.status === "resolved" && localClient.client) {
          const c = localClient.client;
          lines.push(`[VCP_LOCAL_CLIENT: ${c.name} (clientId=${c.clientId}, hostname=${c.hostname}, online=${c.online}, source=${localClient.source ?? "unknown"})]`);
        } else if (localClient.status === "ambiguous") {
          const names = (localClient.candidates ?? []).map((c) => `${c.name}(${c.clientId})`).join(", ");
          lines.push(`[VCP_LOCAL_CLIENT: ambiguous (${localClient.reason ?? "\u591A\u53F0\u673A\u5668\u51B2\u7A81"}\uFF1B\u5019\u9009: ${names}\uFF1B\u8BF7\u52FF\u731C\u6D4B\u673A\u5668\uFF0C\u53EF\u63D0\u9192\u8FD0\u884C vcpdeck self bind <client>)]`);
        } else if (localClient.status === "unbound") {
          lines.push(`[VCP_LOCAL_CLIENT: unbound (${localClient.reason ?? "\u672A\u5339\u914D\u5230\u672C\u673A Client"})]`);
        }
      }
      if (!omitPersona && agent.personaText?.trim()) {
        lines.push("", "--- \u4EBA\u8BBE\u4E0E\u884C\u4E3A\u94C1\u5F8B ---", agent.personaText.trim());
      }
      if (oneRingData && typeof oneRingData === "object") {
        lines.push("", "--- OneRing \u8DE8\u7AEF\u8FD1\u671F\u4E0A\u4E0B\u6587\uFF08\u7ECF VCPDeck \u540C\u6B65\uFF09 ---");
        if (oneRingData.memo?.summary) {
          lines.push(`[OneRingMemo \u77ED\u671F\u6458\u8981 (${oneRingData.memo.generatedAt || "recent"})]`, oneRingData.memo.summary.trim());
        }
        if (oneRingData.messages.length > 0) {
          lines.push(`[\u6700\u8FD1 ${oneRingData.messages.length} \u6761\u8DE8\u7AEF\u6D41\u6C34]`);
          for (const m of oneRingData.messages) {
            const who = m.senderName || (m.role === "assistant" ? agent.name : userName);
            const src = m.frontendSource ? `@${m.frontendSource}` : "";
            const snippet = String(m.content || "").replace(/\s+/g, " ").trim().slice(0, 320);
            lines.push(`- [${m.timestamp || ""}] ${who}${src}: ${snippet}`);
          }
        } else if (params.includeEmptyOneRingNote && !oneRingData.memo?.summary) {
          lines.push("(\u6682\u65E0\u8FD1\u671F OneRing \u6D41\u6C34\u8BB0\u5F55)");
        }
      }
      return lines.join("\n");
    }
    function sanitizeHeaderValue(value) {
      return (value || "").replace(/[\r\n\]\s]+/g, "_").replace(/^_+|_+$/g, "") || "unknown";
    }
    function sanitizeEnvelopeBody(body) {
      return (body || "").replace(/\r\n?/g, "\n").replaceAll(exports2.VCP_BRIDGE_CTX_END, "[/VCP_BRIDGE_CTX_END_ESCAPED]").trim();
    }
    var CONTEXT_BLOCK_RE = /\[VCP_BRIDGE_CTX_START([^\r\n\]]*)\]\r?\n([\s\S]*?)\r?\n?\[\/VCP_BRIDGE_CTX_END\]/g;
    function parseHeaderAttrs(rawAttr) {
      const attrs = {};
      const tokenRe = /([a-zA-Z0-9_-]+)=([^\s\]]+)/g;
      for (let m = tokenRe.exec(rawAttr); m !== null; m = tokenRe.exec(rawAttr)) {
        attrs[m[1]] = m[2];
      }
      const rawKind = attrs.kind;
      const kind = rawKind === "session" || rawKind === "recall" || rawKind === "delta" ? rawKind : "recall";
      const version = Number.parseInt(attrs.v ?? "", 10);
      const recall = Number.parseInt(attrs.recall ?? "", 10);
      const onering = Number.parseInt(attrs.onering ?? "", 10);
      return {
        version: Number.isInteger(version) && version > 0 ? version : 1,
        agent: attrs.agent || "unknown",
        kind,
        recall: Number.isInteger(recall) && recall >= 0 ? recall : 0,
        onering: Number.isInteger(onering) && onering >= 0 ? onering : 0,
        ...attrs.meta === "1" || attrs.meta === "true" ? { meta: true } : {}
      };
    }
    function parseVcpContextBlocks(text) {
      const input = (text || "").replace(/\r\n?/g, "\n");
      const blocks = [];
      const re = new RegExp(CONTEXT_BLOCK_RE.source, "g");
      let lastIndex = 0;
      const cleanParts = [];
      for (let m = re.exec(input); m !== null; m = re.exec(input)) {
        const start = m.index;
        const end = start + m[0].length;
        if (start > lastIndex) {
          cleanParts.push(input.slice(lastIndex, start));
        }
        const headerAttrs = m[1] || "";
        const body = (m[2] || "").trim();
        const headerLineEnd = m[0].indexOf("\n");
        const header = headerLineEnd >= 0 ? m[0].slice(0, headerLineEnd).trim() : m[0];
        blocks.push({
          raw: m[0],
          header,
          meta: parseHeaderAttrs(headerAttrs),
          body,
          start,
          end
        });
        lastIndex = end;
      }
      if (lastIndex < input.length) {
        cleanParts.push(input.slice(lastIndex));
      }
      const cleanText = cleanParts.join("").replace(/^\n+/, "").replace(/\n+$/, "").trim();
      return { blocks, cleanText };
    }
    function stripVcpContextBlocks(text) {
      return parseVcpContextBlocks(text).cleanText;
    }
    function wrapVcpContextBlock(meta, body, userText) {
      const cleanUser = stripVcpContextBlocks(userText);
      const cleanBody = sanitizeEnvelopeBody(body);
      if (!cleanBody)
        return cleanUser;
      const version = meta.version ?? exports2.VCP_BRIDGE_CTX_PROTOCOL_VERSION;
      const agent = sanitizeHeaderValue(meta.agent);
      const recall = Math.max(0, Math.floor(meta.recall));
      const onering = Math.max(0, Math.floor(meta.onering));
      const parts = [
        `${exports2.VCP_BRIDGE_CTX_START_PREFIX} v=${version}`,
        `agent=${agent}`,
        `kind=${meta.kind}`,
        `recall=${recall}`,
        `onering=${onering}`
      ];
      if (meta.meta)
        parts.push("meta=1");
      const header = `${parts.join(" ")}]`;
      const envelope = `${header}
${cleanBody}
${exports2.VCP_BRIDGE_CTX_END}`;
      return cleanUser ? `${envelope}

${cleanUser}` : envelope;
    }
  }
});

// ../shared/dist/notification.js
var require_notification = __commonJS({
  "../shared/dist/notification.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.NotificationProtocolError = exports2.NOTIFICATION_LIMITS = exports2.NOTIFICATION_ERROR_CODES = exports2.NOTIFICATION_LOG_STATUSES = exports2.NTFY_PRIORITIES = exports2.NTFY_AUTH_TYPES = exports2.NOTIFICATION_LEVELS = exports2.NOTIFICATION_CHANNEL_KINDS = void 0;
    exports2.isNtfyChannelConfig = isNtfyChannelConfig;
    exports2.isQqbotChannelConfig = isQqbotChannelConfig;
    exports2.parseNotificationSlug = parseNotificationSlug;
    exports2.parseNotificationChannelKind = parseNotificationChannelKind;
    exports2.parseNotificationLevel = parseNotificationLevel;
    exports2.mapNotificationLevelToNtfyPriority = mapNotificationLevelToNtfyPriority;
    exports2.parseNtfyChannelConfig = parseNtfyChannelConfig;
    exports2.parseQqbotGroupOpenIds = parseQqbotGroupOpenIds;
    exports2.parseQqbotChannelConfig = parseQqbotChannelConfig;
    exports2.parseQqbotChannelSecret = parseQqbotChannelSecret;
    exports2.parseNtfyChannelSecret = parseNtfyChannelSecret;
    exports2.parseNotificationChannelCreateInput = parseNotificationChannelCreateInput;
    exports2.parseNotificationChannelUpdateInput = parseNotificationChannelUpdateInput;
    exports2.parseSendNotificationInput = parseSendNotificationInput;
    exports2.parseNotificationTestInput = parseNotificationTestInput;
    exports2.redactNotificationText = redactNotificationText;
    exports2.NOTIFICATION_CHANNEL_KINDS = ["ntfy", "qqbot"];
    exports2.NOTIFICATION_LEVELS = [
      "info",
      "warn",
      "error",
      "urgent"
    ];
    exports2.NTFY_AUTH_TYPES = ["none", "bearer", "basic"];
    exports2.NTFY_PRIORITIES = [1, 2, 3, 4, 5];
    exports2.NOTIFICATION_LOG_STATUSES = ["sent", "failed"];
    exports2.NOTIFICATION_ERROR_CODES = {
      INVALID_INPUT: "NOTIFICATION_INVALID_INPUT",
      NOT_FOUND: "NOTIFICATION_NOT_FOUND",
      SLUG_CONFLICT: "NOTIFICATION_SLUG_CONFLICT",
      CHANNEL_DISABLED: "NOTIFICATION_CHANNEL_DISABLED",
      NO_DEFAULT_CHANNEL: "NOTIFICATION_NO_DEFAULT_CHANNEL",
      UNSUPPORTED_KIND: "NOTIFICATION_UNSUPPORTED_KIND",
      KEY_UNAVAILABLE: "NOTIFICATION_KEY_UNAVAILABLE",
      PROXY_INVALID: "NOTIFICATION_PROXY_INVALID",
      DELIVERY_FAILED: "NOTIFICATION_DELIVERY_FAILED",
      ADMIN_REQUIRED: "NOTIFICATION_ADMIN_REQUIRED"
    };
    exports2.NOTIFICATION_LIMITS = {
      slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
      maxSlugLength: 32,
      maxNameLength: 80,
      maxDescriptionLength: 500,
      maxTitleLength: 200,
      maxBodyLength: 16e3,
      maxTagsCount: 20,
      maxTagLength: 64,
      maxUrlLength: 2048,
      maxTopicLength: 128,
      maxUsernameLength: 128,
      maxSecretLength: 1024,
      maxQqbotAppIdLength: 64,
      maxQqbotGroupOpenIdsCount: 50,
      maxQqbotGroupOpenIdLength: 128,
      qqbotIdPattern: /^[A-Za-z0-9_-]{4,128}$/,
      defaultNtfyServerUrl: "https://ntfy.sh",
      defaultQqbotTokenUrl: "https://bots.qq.com/app/getAppAccessToken",
      defaultQqbotApiBaseUrl: "https://api.sgroup.qq.com",
      defaultQqbotSandboxApiBaseUrl: "https://sandbox.api.sgroup.qq.com",
      defaultTimeoutMs: 1e4,
      minTimeoutMs: 1e3,
      maxTimeoutMs: 6e4,
      defaultLogRetentionDays: 30
    };
    var NotificationProtocolError = class extends Error {
      code = exports2.NOTIFICATION_ERROR_CODES.INVALID_INPUT;
      constructor(message) {
        super(message);
        this.name = "NotificationProtocolError";
      }
    };
    exports2.NotificationProtocolError = NotificationProtocolError;
    function isNtfyChannelConfig(config) {
      return "topic" in config;
    }
    function isQqbotChannelConfig(config) {
      return "appId" in config && Array.isArray(config.groupOpenIds);
    }
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function requireNonEmptyString(value, field, maxLength) {
      if (typeof value !== "string") {
        throw new NotificationProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
      }
      const trimmed = value.trim();
      if (!trimmed) {
        throw new NotificationProtocolError(`${field} \u4E0D\u80FD\u4E3A\u7A7A`);
      }
      if (trimmed.length > maxLength) {
        throw new NotificationProtocolError(`${field} \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${maxLength} \u4E2A\u5B57\u7B26`);
      }
      return trimmed;
    }
    function optionalString(value, field, maxLength) {
      if (value === void 0 || value === null)
        return void 0;
      if (typeof value !== "string") {
        throw new NotificationProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
      }
      const trimmed = value.trim();
      if (!trimmed)
        return void 0;
      if (trimmed.length > maxLength) {
        throw new NotificationProtocolError(`${field} \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${maxLength} \u4E2A\u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseHttpUrl(value, field) {
      const raw = requireNonEmptyString(value, field, exports2.NOTIFICATION_LIMITS.maxUrlLength);
      let parsed;
      try {
        parsed = new URL(raw);
      } catch {
        throw new NotificationProtocolError(`${field} URL \u683C\u5F0F\u65E0\u6548`);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new NotificationProtocolError(`${field} \u4EC5\u652F\u6301 http \u6216 https \u534F\u8BAE`);
      }
      if (parsed.username || parsed.password) {
        throw new NotificationProtocolError(`${field} \u4E0D\u5141\u8BB8\u5728 URL \u4E2D\u5185\u5D4C\u7528\u6237\u540D\u6216\u5BC6\u7801`);
      }
      return parsed.toString().replace(/\/+$/, "");
    }
    function parseTags(value, field) {
      if (value === void 0 || value === null)
        return void 0;
      const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
      if (!list) {
        throw new NotificationProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32\u6570\u7EC4\u6216\u9017\u53F7\u5206\u9694\u6587\u672C`);
      }
      const result = [];
      for (const item of list) {
        if (typeof item !== "string") {
          throw new NotificationProtocolError(`${field} \u5143\u7D20\u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
        }
        const trimmed = item.trim();
        if (!trimmed)
          continue;
        if (trimmed.length > exports2.NOTIFICATION_LIMITS.maxTagLength) {
          throw new NotificationProtocolError(`${field} \u5355\u4E2A\u6807\u7B7E\u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.NOTIFICATION_LIMITS.maxTagLength}`);
        }
        if (!result.includes(trimmed)) {
          result.push(trimmed);
        }
      }
      if (result.length > exports2.NOTIFICATION_LIMITS.maxTagsCount) {
        throw new NotificationProtocolError(`${field} \u6700\u591A\u652F\u6301 ${exports2.NOTIFICATION_LIMITS.maxTagsCount} \u4E2A\u6807\u7B7E`);
      }
      return result.length > 0 ? result : void 0;
    }
    function parseNotificationSlug(raw) {
      const slug = requireNonEmptyString(raw, "slug", exports2.NOTIFICATION_LIMITS.maxSlugLength);
      if (!exports2.NOTIFICATION_LIMITS.slugPattern.test(slug)) {
        throw new NotificationProtocolError("slug \u5FC5\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4EC5\u5305\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF\uFF081\u201332 \u4F4D\uFF09");
      }
      return slug;
    }
    function parseNotificationChannelKind(raw) {
      if (typeof raw !== "string" || !exports2.NOTIFICATION_CHANNEL_KINDS.includes(raw)) {
        throw new NotificationProtocolError(`\u4E0D\u652F\u6301\u7684\u6E20\u9053\u7C7B\u578B: ${String(raw)}\uFF08\u5F53\u524D\u652F\u6301: ${exports2.NOTIFICATION_CHANNEL_KINDS.join(", ")}\uFF09`);
      }
      return raw;
    }
    function parseNotificationLevel(raw) {
      if (raw === void 0 || raw === null || raw === "") {
        return "info";
      }
      if (typeof raw !== "string" || !exports2.NOTIFICATION_LEVELS.includes(raw)) {
        throw new NotificationProtocolError(`\u65E0\u6548\u7684\u901A\u77E5\u7EA7\u522B: ${String(raw)}\uFF08\u53EF\u9009: ${exports2.NOTIFICATION_LEVELS.join(", ")}\uFF09`);
      }
      return raw;
    }
    function mapNotificationLevelToNtfyPriority(level) {
      switch (level) {
        case "info":
          return 3;
        case "warn":
          return 4;
        case "error":
        case "urgent":
          return 5;
      }
    }
    function parseNtfyChannelConfig(raw) {
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("ntfy config \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const serverUrl = parseHttpUrl(raw.serverUrl ?? exports2.NOTIFICATION_LIMITS.defaultNtfyServerUrl, "config.serverUrl");
      const topic = requireNonEmptyString(raw.topic, "config.topic", exports2.NOTIFICATION_LIMITS.maxTopicLength);
      if (/[\s/\\?#\r\n]/.test(topic)) {
        throw new NotificationProtocolError("config.topic \u4E0D\u80FD\u5305\u542B\u7A7A\u767D\u5B57\u7B26\u3001\u659C\u6760\u3001# \u6216 ? \u7B49 URL \u4FDD\u7559\u5B57\u7B26");
      }
      const rawAuthType = raw.authType ?? "none";
      if (typeof rawAuthType !== "string" || !exports2.NTFY_AUTH_TYPES.includes(rawAuthType)) {
        throw new NotificationProtocolError(`config.authType \u5FC5\u987B\u4E3A ${exports2.NTFY_AUTH_TYPES.join(" | ")}`);
      }
      const authType = rawAuthType;
      const username = optionalString(raw.username, "config.username", exports2.NOTIFICATION_LIMITS.maxUsernameLength);
      if (authType === "basic" && !username) {
        throw new NotificationProtocolError("authType \u4E3A basic \u65F6\u5FC5\u987B\u586B\u5199 config.username");
      }
      let defaultPriority;
      if (raw.defaultPriority !== void 0 && raw.defaultPriority !== null && raw.defaultPriority !== "") {
        const num = typeof raw.defaultPriority === "number" ? raw.defaultPriority : Number(raw.defaultPriority);
        if (!Number.isInteger(num) || num < 1 || num > 5) {
          throw new NotificationProtocolError("config.defaultPriority \u5FC5\u987B\u4E3A 1 \u5230 5 \u7684\u6574\u6570");
        }
        defaultPriority = num;
      }
      const defaultTags = parseTags(raw.defaultTags, "config.defaultTags");
      let timeoutMs;
      if (raw.timeoutMs !== void 0 && raw.timeoutMs !== null && raw.timeoutMs !== "") {
        timeoutMs = parseTimeoutMs(raw.timeoutMs);
      }
      return {
        serverUrl,
        topic,
        authType,
        ...authType === "basic" && username ? { username } : {},
        ...defaultPriority !== void 0 ? { defaultPriority } : {},
        ...defaultTags ? { defaultTags } : {},
        ...timeoutMs !== void 0 ? { timeoutMs } : {}
      };
    }
    function parseTimeoutMs(raw) {
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isInteger(num) || num < exports2.NOTIFICATION_LIMITS.minTimeoutMs || num > exports2.NOTIFICATION_LIMITS.maxTimeoutMs) {
        throw new NotificationProtocolError(`config.timeoutMs \u5FC5\u987B\u4E3A ${exports2.NOTIFICATION_LIMITS.minTimeoutMs} \u5230 ${exports2.NOTIFICATION_LIMITS.maxTimeoutMs} \u7684\u6574\u6570`);
      }
      return num;
    }
    function parseQqbotGroupOpenIds(value, field = "config.groupOpenIds") {
      const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\r\n,]+/) : null;
      if (!list) {
        throw new NotificationProtocolError(`${field} \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32\u6570\u7EC4\u6216\u9017\u53F7/\u6362\u884C\u5206\u9694\u6587\u672C`);
      }
      const result = [];
      for (const item of list) {
        if (typeof item !== "string") {
          throw new NotificationProtocolError(`${field} \u5143\u7D20\u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32`);
        }
        const trimmed = item.trim();
        if (!trimmed)
          continue;
        if (trimmed.length > exports2.NOTIFICATION_LIMITS.maxQqbotGroupOpenIdLength || !exports2.NOTIFICATION_LIMITS.qqbotIdPattern.test(trimmed)) {
          throw new NotificationProtocolError(`${field} \u5305\u542B\u65E0\u6548\u7684\u7FA4 OpenID: ${trimmed}\uFF08\u4EC5\u652F\u6301 4\u2013128 \u4F4D\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF\uFF09`);
        }
        if (!result.includes(trimmed)) {
          result.push(trimmed);
        }
      }
      if (result.length === 0) {
        throw new NotificationProtocolError(`${field} \u81F3\u5C11\u9700\u8981 1 \u4E2A\u7FA4 OpenID`);
      }
      if (result.length > exports2.NOTIFICATION_LIMITS.maxQqbotGroupOpenIdsCount) {
        throw new NotificationProtocolError(`${field} \u6700\u591A\u652F\u6301 ${exports2.NOTIFICATION_LIMITS.maxQqbotGroupOpenIdsCount} \u4E2A\u7FA4 OpenID`);
      }
      return result;
    }
    function parseQqbotChannelConfig(raw) {
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("qqbot config \u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const appId = requireNonEmptyString(raw.appId, "config.appId", exports2.NOTIFICATION_LIMITS.maxQqbotAppIdLength);
      if (!exports2.NOTIFICATION_LIMITS.qqbotIdPattern.test(appId)) {
        throw new NotificationProtocolError("config.appId \u683C\u5F0F\u65E0\u6548\uFF08\u4EC5\u652F\u6301 4\u201364 \u4F4D\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF\uFF09");
      }
      const groupOpenIds = parseQqbotGroupOpenIds(raw.groupOpenIds, "config.groupOpenIds");
      let sandbox;
      if (raw.sandbox !== void 0 && raw.sandbox !== null && raw.sandbox !== "") {
        if (typeof raw.sandbox === "boolean") {
          sandbox = raw.sandbox ? true : void 0;
        } else if (raw.sandbox === "true" || raw.sandbox === "false") {
          sandbox = raw.sandbox === "true" ? true : void 0;
        } else {
          throw new NotificationProtocolError("config.sandbox \u5FC5\u987B\u4E3A\u5E03\u5C14\u503C");
        }
      }
      let timeoutMs;
      if (raw.timeoutMs !== void 0 && raw.timeoutMs !== null && raw.timeoutMs !== "") {
        timeoutMs = parseTimeoutMs(raw.timeoutMs);
      }
      return {
        appId,
        groupOpenIds,
        ...sandbox ? { sandbox: true } : {},
        ...timeoutMs !== void 0 ? { timeoutMs } : {}
      };
    }
    function parseQqbotChannelSecret(raw, requirePresent) {
      if (raw === null || raw === void 0) {
        if (requirePresent) {
          throw new NotificationProtocolError("QQBot \u6E20\u9053\u5FC5\u987B\u586B\u5199 secret.appSecret");
        }
        return null;
      }
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("secret \u5FC5\u987B\u4E3A\u5BF9\u8C61\u6216 null");
      }
      const appSecret = optionalString(raw.appSecret, "secret.appSecret", exports2.NOTIFICATION_LIMITS.maxSecretLength);
      if (!appSecret) {
        if (requirePresent) {
          throw new NotificationProtocolError("QQBot \u6E20\u9053\u5FC5\u987B\u586B\u5199 secret.appSecret");
        }
        return null;
      }
      return { appSecret };
    }
    function parseNtfyChannelSecret(raw, authType, requirePresent) {
      if (raw === null) {
        if (requirePresent && authType !== "none") {
          throw new NotificationProtocolError(`authType \u4E3A ${authType} \u65F6\u5FC5\u987B\u63D0\u4F9B\u5BF9\u5E94\u51ED\u636E`);
        }
        return null;
      }
      if (raw === void 0) {
        if (requirePresent && authType !== "none") {
          throw new NotificationProtocolError(`authType \u4E3A ${authType} \u65F6\u5FC5\u987B\u63D0\u4F9B\u5BF9\u5E94\u51ED\u636E`);
        }
        return null;
      }
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("secret \u5FC5\u987B\u4E3A\u5BF9\u8C61\u6216 null");
      }
      if (authType === "none") {
        return null;
      }
      if (authType === "bearer") {
        const token = optionalString(raw.token, "secret.token", exports2.NOTIFICATION_LIMITS.maxSecretLength);
        if (!token) {
          if (requirePresent) {
            throw new NotificationProtocolError("authType \u4E3A bearer \u65F6\u5FC5\u987B\u586B\u5199 secret.token");
          }
          return null;
        }
        return { token };
      }
      const password = optionalString(raw.password, "secret.password", exports2.NOTIFICATION_LIMITS.maxSecretLength);
      if (!password) {
        if (requirePresent) {
          throw new NotificationProtocolError("authType \u4E3A basic \u65F6\u5FC5\u987B\u586B\u5199 secret.password");
        }
        return null;
      }
      return { password };
    }
    function parseNotificationChannelCreateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A JSON \u5BF9\u8C61");
      }
      const slug = parseNotificationSlug(raw.slug);
      const name = requireNonEmptyString(raw.name, "name", exports2.NOTIFICATION_LIMITS.maxNameLength);
      const description = optionalString(raw.description, "description", exports2.NOTIFICATION_LIMITS.maxDescriptionLength) ?? "";
      const kind = parseNotificationChannelKind(raw.kind);
      const enabled = raw.enabled === void 0 ? true : Boolean(raw.enabled);
      const isDefault = raw.isDefault === void 0 ? false : Boolean(raw.isDefault);
      const proxyId = raw.proxyId === void 0 || raw.proxyId === null || raw.proxyId === "" ? null : requireNonEmptyString(raw.proxyId, "proxyId", 128);
      let config;
      let secret;
      if (kind === "ntfy") {
        const ntfyConfig = parseNtfyChannelConfig(raw.config);
        config = ntfyConfig;
        secret = parseNtfyChannelSecret(raw.secret, ntfyConfig.authType, true);
      } else {
        config = parseQqbotChannelConfig(raw.config);
        secret = parseQqbotChannelSecret(raw.secret, true);
      }
      return {
        slug,
        name,
        description,
        kind,
        enabled,
        isDefault,
        config,
        secret,
        proxyId
      };
    }
    function parseNotificationChannelUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u4E3A JSON \u5BF9\u8C61");
      }
      const out = {};
      if (raw.name !== void 0) {
        out.name = requireNonEmptyString(raw.name, "name", exports2.NOTIFICATION_LIMITS.maxNameLength);
      }
      if (raw.description !== void 0) {
        if (typeof raw.description !== "string") {
          throw new NotificationProtocolError("description \u5FC5\u987B\u4E3A\u5B57\u7B26\u4E32");
        }
        const trimmed = raw.description.trim();
        if (trimmed.length > exports2.NOTIFICATION_LIMITS.maxDescriptionLength) {
          throw new NotificationProtocolError(`description \u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${exports2.NOTIFICATION_LIMITS.maxDescriptionLength} \u4E2A\u5B57\u7B26`);
        }
        out.description = trimmed;
      }
      if (raw.enabled !== void 0) {
        out.enabled = Boolean(raw.enabled);
      }
      if (raw.isDefault !== void 0) {
        out.isDefault = Boolean(raw.isDefault);
      }
      if (raw.proxyId !== void 0) {
        out.proxyId = raw.proxyId === null || raw.proxyId === "" ? null : requireNonEmptyString(raw.proxyId, "proxyId", 128);
      }
      if (raw.config !== void 0) {
        if (!isPlainObject(raw.config)) {
          throw new NotificationProtocolError("config \u5FC5\u987B\u4E3A\u5BF9\u8C61");
        }
        out.config = raw.config;
      }
      if (raw.secret !== void 0) {
        if (raw.secret === null) {
          out.secret = null;
        } else {
          if (!isPlainObject(raw.secret)) {
            throw new NotificationProtocolError("secret \u5FC5\u987B\u4E3A\u5BF9\u8C61\u6216 null");
          }
          const token = optionalString(raw.secret.token, "secret.token", exports2.NOTIFICATION_LIMITS.maxSecretLength);
          const password = optionalString(raw.secret.password, "secret.password", exports2.NOTIFICATION_LIMITS.maxSecretLength);
          const appSecret = optionalString(raw.secret.appSecret, "secret.appSecret", exports2.NOTIFICATION_LIMITS.maxSecretLength);
          if (!token && !password && !appSecret) {
            out.secret = null;
          } else {
            out.secret = {
              ...token ? { token } : {},
              ...password ? { password } : {},
              ...appSecret ? { appSecret } : {}
            };
          }
        }
      }
      return out;
    }
    function parseSendNotificationInput(raw) {
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("\u53D1\u9001\u901A\u77E5\u5165\u53C2\u5FC5\u987B\u4E3A JSON \u5BF9\u8C61");
      }
      const channel = optionalString(raw.channel, "channel", 128);
      const title = optionalString(raw.title, "title", exports2.NOTIFICATION_LIMITS.maxTitleLength);
      const body = requireNonEmptyString(raw.body, "body", exports2.NOTIFICATION_LIMITS.maxBodyLength);
      const level = parseNotificationLevel(raw.level);
      const tags = parseTags(raw.tags, "tags");
      const clickUrl = raw.clickUrl !== void 0 && raw.clickUrl !== null && raw.clickUrl !== "" ? parseHttpUrl(raw.clickUrl, "clickUrl") : void 0;
      const markdown = raw.markdown === void 0 ? void 0 : Boolean(raw.markdown);
      let extras;
      if (raw.extras !== void 0 && raw.extras !== null) {
        if (!isPlainObject(raw.extras)) {
          throw new NotificationProtocolError("extras \u5FC5\u987B\u4E3A\u5BF9\u8C61");
        }
        extras = raw.extras;
      }
      return {
        ...channel ? { channel } : {},
        ...title ? { title } : {},
        body,
        level,
        ...tags ? { tags } : {},
        ...clickUrl ? { clickUrl } : {},
        ...markdown !== void 0 ? { markdown } : {},
        ...extras ? { extras } : {}
      };
    }
    function parseNotificationTestInput(raw) {
      if (raw === void 0 || raw === null)
        return {};
      if (!isPlainObject(raw)) {
        throw new NotificationProtocolError("\u6D4B\u8BD5\u901A\u77E5\u53C2\u6570\u5FC5\u987B\u4E3A\u5BF9\u8C61");
      }
      const title = optionalString(raw.title, "title", exports2.NOTIFICATION_LIMITS.maxTitleLength);
      const body = optionalString(raw.body, "body", exports2.NOTIFICATION_LIMITS.maxBodyLength);
      return {
        ...title ? { title } : {},
        ...body ? { body } : {}
      };
    }
    function redactNotificationText(text, secrets) {
      let result = text;
      for (const s of secrets) {
        if (typeof s === "string" && s.length > 0) {
          result = result.split(s).join("***");
        }
      }
      return result;
    }
  }
});

// ../shared/dist/event-bus.js
var require_event_bus = __commonJS({
  "../shared/dist/event-bus.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.EVENT_CATALOG_TARGET_TYPES = exports2.EVENT_PROBE_CLIENT_SCOPES = exports2.EventBusProtocolError = exports2.EVENT_BUS_ERROR_CODES = exports2.EVENT_BUS_LIMITS = exports2.EVENT_QUIET_HOURS_MODES = exports2.EVENT_COOLDOWN_SCOPES = exports2.EVENT_DELIVERY_STATUSES = exports2.EVENT_TARGET_TYPES = exports2.EVENT_SEVERITIES = void 0;
    exports2.isEventSeverity = isEventSeverity;
    exports2.isEventTargetType = isEventTargetType;
    exports2.isEventCooldownScope = isEventCooldownScope;
    exports2.isEventDeliveryStatus = isEventDeliveryStatus;
    exports2.parsePublishEventInput = parsePublishEventInput;
    exports2.parseTargetConfig = parseTargetConfig;
    exports2.parseCreateEventSubscriptionInput = parseCreateEventSubscriptionInput;
    exports2.parseUpdateEventSubscriptionInput = parseUpdateEventSubscriptionInput;
    exports2.parsePreviewSubscriptionInput = parsePreviewSubscriptionInput;
    exports2.parsePullEventsInput = parsePullEventsInput;
    exports2.parseAckDeliveryInput = parseAckDeliveryInput;
    exports2.parseNackDeliveryInput = parseNackDeliveryInput;
    exports2.isEventProbeClientScope = isEventProbeClientScope;
    exports2.parseUpdateEventProbeConfigInput = parseUpdateEventProbeConfigInput;
    exports2.parsePruneEventsInput = parsePruneEventsInput;
    exports2.isEventCatalogTargetType = isEventCatalogTargetType;
    exports2.parseUpsertEventAnnotationInput = parseUpsertEventAnnotationInput;
    var notification_js_1 = require_notification();
    exports2.EVENT_SEVERITIES = ["info", "warn", "critical"];
    exports2.EVENT_TARGET_TYPES = [
      "a2a_agent",
      "pull_queue",
      "webhook",
      "notification"
    ];
    exports2.EVENT_DELIVERY_STATUSES = [
      "pending",
      "leased",
      "running",
      "acked",
      "failed",
      "dead"
    ];
    exports2.EVENT_COOLDOWN_SCOPES = [
      "dedupeKey",
      "subject",
      "subscription"
    ];
    exports2.EVENT_QUIET_HOURS_MODES = ["suppress", "silent", "once"];
    exports2.EVENT_BUS_LIMITS = {
      DOMAIN_MAX_LENGTH: 64,
      TYPE_MAX_LENGTH: 128,
      SOURCE_MAX_LENGTH: 128,
      SUBJECT_MAX_LENGTH: 256,
      DEDUPE_KEY_MAX_LENGTH: 256,
      IDEMPOTENCY_KEY_MAX_LENGTH: 128,
      SUBSCRIPTION_NAME_MAX_LENGTH: 64,
      TOPIC_PATTERNS_MAX: 32,
      PAYLOAD_MAX_BYTES: 64 * 1024,
      MAX_HOP_COUNT: 3,
      PULL_LIMIT_DEFAULT: 10,
      PULL_LIMIT_MAX: 50,
      LEASE_SEC_DEFAULT: 60,
      LEASE_SEC_MIN: 5,
      LEASE_SEC_MAX: 3600,
      COOLDOWN_SEC_MAX: 86400 * 7,
      SETTLE_SEC_MAX: 3600,
      CONSECUTIVE_HITS_MAX: 100,
      MAX_ATTEMPTS_MIN: 1,
      MAX_ATTEMPTS_MAX: 20,
      WEBHOOK_TIMEOUT_MS_DEFAULT: 1e4,
      WEBHOOK_TIMEOUT_MS_MIN: 1e3,
      WEBHOOK_TIMEOUT_MS_MAX: 6e4,
      NOTIFICATION_TITLE_TEMPLATE_MAX_LENGTH: 512,
      NOTIFICATION_BODY_TEMPLATE_MAX_LENGTH: 8192,
      NOTIFICATION_CLICK_URL_TEMPLATE_MAX_LENGTH: 2048,
      NOTIFICATION_MAPS_MAX_TABLES: 16,
      NOTIFICATION_MAPS_MAX_ENTRIES_PER_TABLE: 256,
      NOTIFICATION_TAGS_MAX: 16,
      CONDITION_IN_MAX_ITEMS: 128
    };
    exports2.EVENT_BUS_ERROR_CODES = [
      "EVENT_BUS_INVALID_INPUT",
      "EVENT_SUBSCRIPTION_NOT_FOUND",
      "EVENT_SUBSCRIPTION_CONFLICT",
      "EVENT_SUBSCRIPTION_TYPE_MISMATCH",
      "EVENT_DELIVERY_NOT_FOUND",
      "EVENT_DELIVERY_STATE_INVALID",
      "EVENT_NOT_FOUND"
    ];
    var EventBusProtocolError = class extends Error {
      code;
      constructor(message, code = "EVENT_BUS_INVALID_INPUT") {
        super(message);
        this.name = "EventBusProtocolError";
        this.code = code;
      }
    };
    exports2.EventBusProtocolError = EventBusProtocolError;
    exports2.EVENT_PROBE_CLIENT_SCOPES = [
      "all",
      "whitelist",
      "blacklist"
    ];
    exports2.EVENT_CATALOG_TARGET_TYPES = ["domain", "source", "type"];
    var DOMAIN_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
    var SUBSCRIPTION_DOMAIN_RE = /^(\*|[a-z0-9][a-z0-9._-]{0,63})$/;
    var TYPE_RE = /^[a-z0-9][a-z0-9._:-]{0,127}$/;
    var TOPIC_PATTERN_RE = /^[a-z0-9*][a-z0-9._:*-]{0,127}$/;
    var SUB_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
    var NOTIFICATION_MAP_TABLE_RE = /^[a-zA-Z0-9_-]{1,32}$/;
    var HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
    function assertPlainObject(value, label) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new EventBusProtocolError(`${label} \u5FC5\u987B\u662F JSON \u5BF9\u8C61`);
      }
      return value;
    }
    function reqString(value, field, maxLength, pattern) {
      if (typeof value !== "string") {
        throw new EventBusProtocolError(`${field} \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      const trimmed = value.trim();
      if (trimmed.length < 1 || trimmed.length > maxLength) {
        throw new EventBusProtocolError(`${field} \u957F\u5EA6\u5FC5\u987B\u5728 1\u2013${maxLength} \u4E4B\u95F4`);
      }
      if (pattern && !pattern.test(trimmed)) {
        throw new EventBusProtocolError(`${field} \u683C\u5F0F\u65E0\u6548: ${trimmed}`);
      }
      return trimmed;
    }
    function optString(value, field, maxLength, pattern) {
      if (value === void 0 || value === null || value === "")
        return void 0;
      return reqString(value, field, maxLength, pattern);
    }
    function optInt(value, field, min, max) {
      if (value === void 0 || value === null)
        return void 0;
      if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
        throw new EventBusProtocolError(`${field} \u5FC5\u987B\u662F ${min}\u2013${max} \u7684\u6574\u6570`);
      }
      return value;
    }
    function isEventSeverity(value) {
      return typeof value === "string" && exports2.EVENT_SEVERITIES.includes(value);
    }
    function isEventTargetType(value) {
      return typeof value === "string" && exports2.EVENT_TARGET_TYPES.includes(value);
    }
    function isEventCooldownScope(value) {
      return typeof value === "string" && exports2.EVENT_COOLDOWN_SCOPES.includes(value);
    }
    function parseQuietHoursConfig(value) {
      if (value === void 0 || value === null)
        return void 0;
      const raw = assertPlainObject(value, "targetConfig.quietHours");
      const enabled = raw.enabled === void 0 ? true : Boolean(raw.enabled);
      const start = reqString(raw.start, "targetConfig.quietHours.start", 5, HH_MM_RE);
      const end = reqString(raw.end, "targetConfig.quietHours.end", 5, HH_MM_RE);
      let mode = "suppress";
      if (raw.mode !== void 0 && raw.mode !== null && raw.mode !== "") {
        if (typeof raw.mode !== "string" || !exports2.EVENT_QUIET_HOURS_MODES.includes(raw.mode)) {
          throw new EventBusProtocolError(`targetConfig.quietHours.mode \u5FC5\u987B\u662F ${exports2.EVENT_QUIET_HOURS_MODES.join(" / ")}`);
        }
        mode = raw.mode;
      }
      let allowTypes;
      if (raw.allowTypes !== void 0 && raw.allowTypes !== null) {
        if (!Array.isArray(raw.allowTypes)) {
          throw new EventBusProtocolError("targetConfig.quietHours.allowTypes \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
        }
        if (raw.allowTypes.length > exports2.EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX) {
          throw new EventBusProtocolError(`targetConfig.quietHours.allowTypes \u6570\u91CF\u4E0D\u5F97\u8D85\u8FC7 ${exports2.EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX}`);
        }
        const seen = /* @__PURE__ */ new Set();
        const list = [];
        for (const item of raw.allowTypes) {
          const p = reqString(item, "targetConfig.quietHours.allowTypes[]", exports2.EVENT_BUS_LIMITS.TYPE_MAX_LENGTH, TOPIC_PATTERN_RE);
          if (!seen.has(p)) {
            seen.add(p);
            list.push(p);
          }
        }
        if (list.length > 0)
          allowTypes = list;
      }
      const timezoneOffsetMin = optInt(raw.timezoneOffsetMin, "targetConfig.quietHours.timezoneOffsetMin", -720, 840);
      return {
        enabled,
        start,
        end,
        mode,
        ...allowTypes ? { allowTypes } : {},
        ...timezoneOffsetMin !== void 0 ? { timezoneOffsetMin } : {}
      };
    }
    function isEventDeliveryStatus(value) {
      return typeof value === "string" && exports2.EVENT_DELIVERY_STATUSES.includes(value);
    }
    function parsePublishEventInput(value) {
      const input = assertPlainObject(value, "\u4E8B\u4EF6\u53D1\u5E03\u8BF7\u6C42");
      const domain = optString(input.domain, "domain", exports2.EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH, DOMAIN_RE) ?? "default";
      const type = reqString(input.type, "type", exports2.EVENT_BUS_LIMITS.TYPE_MAX_LENGTH, TYPE_RE);
      const source = reqString(input.source, "source", exports2.EVENT_BUS_LIMITS.SOURCE_MAX_LENGTH);
      let severity = "info";
      if (input.severity !== void 0) {
        if (!isEventSeverity(input.severity)) {
          throw new EventBusProtocolError(`severity \u5FC5\u987B\u662F ${exports2.EVENT_SEVERITIES.join(" / ")}`);
        }
        severity = input.severity;
      }
      const subject = optString(input.subject, "subject", exports2.EVENT_BUS_LIMITS.SUBJECT_MAX_LENGTH);
      const dedupeKey = optString(input.dedupeKey, "dedupeKey", exports2.EVENT_BUS_LIMITS.DEDUPE_KEY_MAX_LENGTH);
      const idempotencyKey = optString(input.idempotencyKey, "idempotencyKey", exports2.EVENT_BUS_LIMITS.IDEMPOTENCY_KEY_MAX_LENGTH);
      const correlationId = optString(input.correlationId, "correlationId", 128);
      const causationId = optString(input.causationId, "causationId", 128);
      const hopCount = optInt(input.hopCount, "hopCount", 0, 16) ?? 0;
      let payload = {};
      if (input.payload !== void 0) {
        payload = assertPlainObject(input.payload, "payload");
        const serialized = JSON.stringify(payload);
        if (serialized.length > exports2.EVENT_BUS_LIMITS.PAYLOAD_MAX_BYTES) {
          throw new EventBusProtocolError(`payload \u4F53\u79EF\u8D85\u8FC7\u4E0A\u9650 ${exports2.EVENT_BUS_LIMITS.PAYLOAD_MAX_BYTES} \u5B57\u8282`);
        }
      }
      let occurredAt;
      if (input.occurredAt !== void 0 && input.occurredAt !== null) {
        if (typeof input.occurredAt !== "string") {
          throw new EventBusProtocolError("occurredAt \u5FC5\u987B\u662F ISO \u65F6\u95F4\u5B57\u7B26\u4E32");
        }
        const ts = Date.parse(input.occurredAt);
        if (Number.isNaN(ts)) {
          throw new EventBusProtocolError("occurredAt \u4E0D\u662F\u5408\u6CD5\u7684\u65F6\u95F4\u5B57\u7B26\u4E32");
        }
        occurredAt = new Date(ts).toISOString();
      }
      return {
        domain,
        type,
        source,
        severity,
        ...subject !== void 0 ? { subject } : {},
        ...dedupeKey !== void 0 ? { dedupeKey } : {},
        ...idempotencyKey !== void 0 ? { idempotencyKey } : {},
        ...correlationId !== void 0 ? { correlationId } : {},
        ...causationId !== void 0 ? { causationId } : {},
        hopCount,
        payload,
        ...occurredAt !== void 0 ? { occurredAt } : {}
      };
    }
    function parseTopicPatterns(value) {
      if (!Array.isArray(value) || value.length === 0) {
        throw new EventBusProtocolError("topicPatterns \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32\u6570\u7EC4");
      }
      if (value.length > exports2.EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX) {
        throw new EventBusProtocolError(`topicPatterns \u6570\u91CF\u4E0D\u5F97\u8D85\u8FC7 ${exports2.EVENT_BUS_LIMITS.TOPIC_PATTERNS_MAX}`);
      }
      const out = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of value) {
        const p = reqString(item, "topicPatterns[]", exports2.EVENT_BUS_LIMITS.TYPE_MAX_LENGTH, TOPIC_PATTERN_RE);
        if (!seen.has(p)) {
          seen.add(p);
          out.push(p);
        }
      }
      return out;
    }
    function parseCondition(value) {
      if (value === void 0 || value === null)
        return {};
      const obj = assertPlainObject(value, "condition");
      const serialized = JSON.stringify(obj);
      if (serialized.length > 8192) {
        throw new EventBusProtocolError("condition \u4F53\u79EF\u8D85\u8FC7 8192 \u5B57\u8282\u4E0A\u9650");
      }
      for (const [field, condVal] of Object.entries(obj)) {
        if (condVal && typeof condVal === "object" && !Array.isArray(condVal) && "inIgnoreCase" in condVal) {
          const rawList = condVal.inIgnoreCase;
          if (!Array.isArray(rawList) || rawList.length === 0) {
            throw new EventBusProtocolError(`condition.${field}.inIgnoreCase \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32\u6570\u7EC4`);
          }
          if (rawList.length > exports2.EVENT_BUS_LIMITS.CONDITION_IN_MAX_ITEMS) {
            throw new EventBusProtocolError(`condition.${field}.inIgnoreCase \u6570\u91CF\u4E0D\u5F97\u8D85\u8FC7 ${exports2.EVENT_BUS_LIMITS.CONDITION_IN_MAX_ITEMS}`);
          }
          for (const item of rawList) {
            if (typeof item !== "string" || item.trim().length === 0 || item.length > 256) {
              throw new EventBusProtocolError(`condition.${field}.inIgnoreCase \u5143\u7D20\u5FC5\u987B\u662F 1\u2013256 \u5B57\u7B26\u7684\u975E\u7A7A\u5B57\u7B26\u4E32`);
            }
          }
        }
      }
      return obj;
    }
    function parseTargetConfig(targetType, value) {
      const cfg = assertPlainObject(value ?? {}, "targetConfig");
      if (targetType === "a2a_agent") {
        const agentId = optString(cfg.agentId, "targetConfig.agentId", 128);
        const agentPlacementId = optString(cfg.agentPlacementId, "targetConfig.agentPlacementId", 128);
        if (!agentId && !agentPlacementId) {
          throw new EventBusProtocolError("a2a_agent \u8BA2\u9605\u5FC5\u987B\u6307\u5B9A agentId \u6216 agentPlacementId");
        }
        const promptTemplate = reqString(cfg.promptTemplate, "targetConfig.promptTemplate", 8192);
        return {
          ...agentId ? { agentId } : {},
          ...agentPlacementId ? { agentPlacementId } : {},
          promptTemplate
        };
      }
      if (targetType === "pull_queue") {
        const leaseSec = optInt(cfg.leaseSec, "targetConfig.leaseSec", exports2.EVENT_BUS_LIMITS.LEASE_SEC_MIN, exports2.EVENT_BUS_LIMITS.LEASE_SEC_MAX);
        return { ...leaseSec !== void 0 ? { leaseSec } : {} };
      }
      if (targetType === "notification") {
        const channel = optString(cfg.channel, "targetConfig.channel", 128);
        let level;
        if (cfg.level !== void 0 && cfg.level !== null && cfg.level !== "") {
          if (typeof cfg.level !== "string" || cfg.level !== "auto" && !notification_js_1.NOTIFICATION_LEVELS.includes(cfg.level)) {
            throw new EventBusProtocolError(`targetConfig.level \u5FC5\u987B\u662F auto / ${notification_js_1.NOTIFICATION_LEVELS.join(" / ")}`);
          }
          level = cfg.level;
        }
        const titleTemplate = optString(cfg.titleTemplate, "targetConfig.titleTemplate", exports2.EVENT_BUS_LIMITS.NOTIFICATION_TITLE_TEMPLATE_MAX_LENGTH);
        const bodyTemplate = reqString(cfg.bodyTemplate, "targetConfig.bodyTemplate", exports2.EVENT_BUS_LIMITS.NOTIFICATION_BODY_TEMPLATE_MAX_LENGTH);
        let tags;
        if (cfg.tags !== void 0 && cfg.tags !== null) {
          if (!Array.isArray(cfg.tags)) {
            throw new EventBusProtocolError("targetConfig.tags \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
          }
          if (cfg.tags.length > exports2.EVENT_BUS_LIMITS.NOTIFICATION_TAGS_MAX) {
            throw new EventBusProtocolError(`targetConfig.tags \u6570\u91CF\u4E0D\u5F97\u8D85\u8FC7 ${exports2.EVENT_BUS_LIMITS.NOTIFICATION_TAGS_MAX}`);
          }
          const parsedTags = [];
          for (const item of cfg.tags) {
            const t = reqString(item, "targetConfig.tags[]", 64);
            if (!parsedTags.includes(t))
              parsedTags.push(t);
          }
          if (parsedTags.length > 0)
            tags = parsedTags;
        }
        const clickUrlTemplate = optString(cfg.clickUrlTemplate, "targetConfig.clickUrlTemplate", exports2.EVENT_BUS_LIMITS.NOTIFICATION_CLICK_URL_TEMPLATE_MAX_LENGTH);
        const markdown = cfg.markdown === void 0 ? void 0 : Boolean(cfg.markdown);
        const skipIfEmptyBody = cfg.skipIfEmptyBody === void 0 ? void 0 : Boolean(cfg.skipIfEmptyBody);
        const quietHours = parseQuietHoursConfig(cfg.quietHours);
        const pairGuard = cfg.pairGuard === void 0 ? void 0 : Boolean(cfg.pairGuard);
        let maps;
        if (cfg.maps !== void 0 && cfg.maps !== null) {
          const rawMaps = assertPlainObject(cfg.maps, "targetConfig.maps");
          const tableEntries = Object.entries(rawMaps);
          if (tableEntries.length > exports2.EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_TABLES) {
            throw new EventBusProtocolError(`targetConfig.maps \u6700\u591A\u652F\u6301 ${exports2.EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_TABLES} \u5F20\u6620\u5C04\u8868`);
          }
          maps = {};
          for (const [tableName, rawTable] of tableEntries) {
            if (!NOTIFICATION_MAP_TABLE_RE.test(tableName)) {
              throw new EventBusProtocolError(`targetConfig.maps \u8868\u540D\u65E0\u6548: ${tableName}\uFF08\u4EC5\u652F\u6301\u5B57\u6BCD/\u6570\u5B57/\u4E0B\u5212\u7EBF/\u77ED\u6A2A\u7EBF\uFF0C1\u201332 \u5B57\u7B26\uFF09`);
            }
            const tableObj = assertPlainObject(rawTable, `targetConfig.maps.${tableName}`);
            const entries = Object.entries(tableObj);
            if (entries.length > exports2.EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_ENTRIES_PER_TABLE) {
              throw new EventBusProtocolError(`targetConfig.maps.${tableName} \u6761\u76EE\u6570\u4E0D\u5F97\u8D85\u8FC7 ${exports2.EVENT_BUS_LIMITS.NOTIFICATION_MAPS_MAX_ENTRIES_PER_TABLE}`);
            }
            const cleanTable = {};
            for (const [k, v] of entries) {
              if (k.length === 0 || k.length > 256) {
                throw new EventBusProtocolError(`targetConfig.maps.${tableName} \u7684 key \u957F\u5EA6\u5FC5\u987B\u5728 1\u2013256 \u4E4B\u95F4`);
              }
              if (typeof v !== "string" || v.length > 512) {
                throw new EventBusProtocolError(`targetConfig.maps.${tableName}.${k} \u7684\u503C\u5FC5\u987B\u662F \u2264512 \u5B57\u7B26\u7684\u5B57\u7B26\u4E32`);
              }
              cleanTable[k] = v;
            }
            maps[tableName] = cleanTable;
          }
        }
        return {
          ...channel ? { channel } : {},
          ...level ? { level } : {},
          ...titleTemplate ? { titleTemplate } : {},
          bodyTemplate,
          ...tags ? { tags } : {},
          ...clickUrlTemplate ? { clickUrlTemplate } : {},
          ...markdown !== void 0 ? { markdown } : {},
          ...maps ? { maps } : {},
          ...skipIfEmptyBody !== void 0 ? { skipIfEmptyBody } : {},
          ...quietHours ? { quietHours } : {},
          ...pairGuard !== void 0 ? { pairGuard } : {}
        };
      }
      const url = reqString(cfg.url, "targetConfig.url", 2048);
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch {
        throw new EventBusProtocolError("targetConfig.url \u4E0D\u662F\u5408\u6CD5 URL");
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new EventBusProtocolError("targetConfig.url \u4EC5\u652F\u6301 http/https");
      }
      const secret = optString(cfg.secret, "targetConfig.secret", 256);
      const timeoutMs = optInt(cfg.timeoutMs, "targetConfig.timeoutMs", exports2.EVENT_BUS_LIMITS.WEBHOOK_TIMEOUT_MS_MIN, exports2.EVENT_BUS_LIMITS.WEBHOOK_TIMEOUT_MS_MAX);
      let headers;
      if (cfg.headers !== void 0) {
        const raw = assertPlainObject(cfg.headers, "targetConfig.headers");
        headers = {};
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v !== "string") {
            throw new EventBusProtocolError(`targetConfig.headers.${k} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
          }
          headers[k] = v;
        }
      }
      return {
        url,
        ...secret ? { secret } : {},
        ...headers ? { headers } : {},
        ...timeoutMs !== void 0 ? { timeoutMs } : {}
      };
    }
    function parseCreateEventSubscriptionInput(value) {
      const input = assertPlainObject(value, "\u521B\u5EFA\u8BA2\u9605\u8BF7\u6C42");
      const name = reqString(input.name, "name", exports2.EVENT_BUS_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH, SUB_NAME_RE);
      if (!isEventTargetType(input.targetType)) {
        throw new EventBusProtocolError(`targetType \u5FC5\u987B\u662F ${exports2.EVENT_TARGET_TYPES.join(" / ")}`);
      }
      const domain = optString(input.domain, "domain", exports2.EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH, SUBSCRIPTION_DOMAIN_RE) ?? "*";
      const topicPatterns = parseTopicPatterns(input.topicPatterns);
      const condition = parseCondition(input.condition);
      const cooldownSec = optInt(input.cooldownSec, "cooldownSec", 0, exports2.EVENT_BUS_LIMITS.COOLDOWN_SEC_MAX) ?? 0;
      let cooldownScope = "dedupeKey";
      if (input.cooldownScope !== void 0 && input.cooldownScope !== null && input.cooldownScope !== "") {
        if (!isEventCooldownScope(input.cooldownScope)) {
          throw new EventBusProtocolError(`cooldownScope \u5FC5\u987B\u662F ${exports2.EVENT_COOLDOWN_SCOPES.join(" / ")}`);
        }
        cooldownScope = input.cooldownScope;
      }
      const consecutiveHits = optInt(input.consecutiveHits, "consecutiveHits", 1, exports2.EVENT_BUS_LIMITS.CONSECUTIVE_HITS_MAX) ?? 1;
      const maxAttempts = optInt(input.maxAttempts, "maxAttempts", exports2.EVENT_BUS_LIMITS.MAX_ATTEMPTS_MIN, exports2.EVENT_BUS_LIMITS.MAX_ATTEMPTS_MAX) ?? 5;
      const enabled = input.enabled === void 0 ? true : Boolean(input.enabled);
      const orderedBySubject = input.orderedBySubject === void 0 ? false : Boolean(input.orderedBySubject);
      const settleSec = optInt(input.settleSec, "settleSec", 0, exports2.EVENT_BUS_LIMITS.SETTLE_SEC_MAX) ?? 0;
      const targetConfig = parseTargetConfig(input.targetType, input.targetConfig);
      return {
        name,
        enabled,
        domain,
        topicPatterns,
        condition,
        cooldownSec,
        cooldownScope,
        consecutiveHits,
        orderedBySubject,
        settleSec,
        targetType: input.targetType,
        targetConfig,
        maxAttempts
      };
    }
    function parseUpdateEventSubscriptionInput(value, existingTargetType) {
      const input = assertPlainObject(value, "\u66F4\u65B0\u8BA2\u9605\u8BF7\u6C42");
      const out = {};
      if (input.name !== void 0) {
        out.name = reqString(input.name, "name", exports2.EVENT_BUS_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH, SUB_NAME_RE);
      }
      if (input.enabled !== void 0) {
        out.enabled = Boolean(input.enabled);
      }
      if (input.domain !== void 0) {
        out.domain = reqString(input.domain, "domain", exports2.EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH, SUBSCRIPTION_DOMAIN_RE);
      }
      if (input.topicPatterns !== void 0) {
        out.topicPatterns = parseTopicPatterns(input.topicPatterns);
      }
      if (input.condition !== void 0) {
        out.condition = parseCondition(input.condition);
      }
      if (input.cooldownSec !== void 0) {
        out.cooldownSec = optInt(input.cooldownSec, "cooldownSec", 0, exports2.EVENT_BUS_LIMITS.COOLDOWN_SEC_MAX);
      }
      if (input.cooldownScope !== void 0) {
        if (!isEventCooldownScope(input.cooldownScope)) {
          throw new EventBusProtocolError(`cooldownScope \u5FC5\u987B\u662F ${exports2.EVENT_COOLDOWN_SCOPES.join(" / ")}`);
        }
        out.cooldownScope = input.cooldownScope;
      }
      if (input.consecutiveHits !== void 0) {
        out.consecutiveHits = optInt(input.consecutiveHits, "consecutiveHits", 1, exports2.EVENT_BUS_LIMITS.CONSECUTIVE_HITS_MAX);
      }
      if (input.orderedBySubject !== void 0) {
        out.orderedBySubject = Boolean(input.orderedBySubject);
      }
      if (input.settleSec !== void 0) {
        out.settleSec = optInt(input.settleSec, "settleSec", 0, exports2.EVENT_BUS_LIMITS.SETTLE_SEC_MAX);
      }
      if (input.maxAttempts !== void 0) {
        out.maxAttempts = optInt(input.maxAttempts, "maxAttempts", exports2.EVENT_BUS_LIMITS.MAX_ATTEMPTS_MIN, exports2.EVENT_BUS_LIMITS.MAX_ATTEMPTS_MAX);
      }
      if (input.targetConfig !== void 0) {
        out.targetConfig = parseTargetConfig(existingTargetType, input.targetConfig);
      }
      return out;
    }
    function parsePreviewSubscriptionInput(value) {
      const input = assertPlainObject(value, "\u8BA2\u9605\u9884\u89C8\u8BF7\u6C42");
      const eventId = optString(input.eventId, "eventId", 128);
      let sampleEvent;
      if (!eventId) {
        if (input.sampleEvent === void 0 || input.sampleEvent === null) {
          throw new EventBusProtocolError("\u9884\u89C8\u8BF7\u6C42\u5FC5\u987B\u63D0\u4F9B eventId \u6216 sampleEvent");
        }
        const rawSample = assertPlainObject(input.sampleEvent, "sampleEvent");
        const parsed = parsePublishEventInput({
          domain: "default",
          source: "preview",
          ...rawSample
        });
        sampleEvent = parsed;
      }
      if (!isEventTargetType(input.targetType)) {
        throw new EventBusProtocolError(`targetType \u5FC5\u987B\u662F ${exports2.EVENT_TARGET_TYPES.join(" / ")}`);
      }
      const domain = optString(input.domain, "domain", exports2.EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH, SUBSCRIPTION_DOMAIN_RE) ?? "*";
      const topicPatterns = parseTopicPatterns(input.topicPatterns);
      const condition = parseCondition(input.condition);
      const targetConfig = parseTargetConfig(input.targetType, input.targetConfig);
      return {
        ...eventId ? { eventId } : {},
        ...sampleEvent ? { sampleEvent } : {},
        domain,
        topicPatterns,
        condition,
        targetType: input.targetType,
        targetConfig
      };
    }
    function parsePullEventsInput(value) {
      if (value === void 0 || value === null)
        return {};
      const input = assertPlainObject(value, "\u62C9\u53D6\u4E8B\u4EF6\u8BF7\u6C42");
      const limit = optInt(input.limit, "limit", 1, exports2.EVENT_BUS_LIMITS.PULL_LIMIT_MAX);
      const leaseSec = optInt(input.leaseSec, "leaseSec", exports2.EVENT_BUS_LIMITS.LEASE_SEC_MIN, exports2.EVENT_BUS_LIMITS.LEASE_SEC_MAX);
      const consumer = optString(input.consumer, "consumer", 128);
      return {
        ...limit !== void 0 ? { limit } : {},
        ...leaseSec !== void 0 ? { leaseSec } : {},
        ...consumer !== void 0 ? { consumer } : {}
      };
    }
    function parseAckDeliveryInput(value) {
      if (value === void 0 || value === null)
        return {};
      const input = assertPlainObject(value, "ACK \u8BF7\u6C42");
      const summary = optString(input.summary, "summary", 2e3);
      return { ...summary !== void 0 ? { summary } : {} };
    }
    function parseNackDeliveryInput(value) {
      if (value === void 0 || value === null)
        return {};
      const input = assertPlainObject(value, "NACK \u8BF7\u6C42");
      const error = optString(input.error, "error", 2e3);
      const retryAfterSec = optInt(input.retryAfterSec, "retryAfterSec", 0, 86400);
      const dead = input.dead === void 0 ? void 0 : Boolean(input.dead);
      return {
        ...error !== void 0 ? { error } : {},
        ...retryAfterSec !== void 0 ? { retryAfterSec } : {},
        ...dead !== void 0 ? { dead } : {}
      };
    }
    function isEventProbeClientScope(value) {
      return typeof value === "string" && exports2.EVENT_PROBE_CLIENT_SCOPES.includes(value);
    }
    function parseUpdateEventProbeConfigInput(value) {
      const input = assertPlainObject(value, "\u66F4\u65B0\u76D1\u63A7\u63A2\u9488\u914D\u7F6E\u8BF7\u6C42");
      const out = {};
      if (input.enabled !== void 0)
        out.enabled = Boolean(input.enabled);
      if (input.clientLifecycleEnabled !== void 0) {
        out.clientLifecycleEnabled = Boolean(input.clientLifecycleEnabled);
      }
      if (input.cpuHighEnabled !== void 0) {
        out.cpuHighEnabled = Boolean(input.cpuHighEnabled);
      }
      if (input.memHighEnabled !== void 0) {
        out.memHighEnabled = Boolean(input.memHighEnabled);
      }
      if (input.diskHighEnabled !== void 0) {
        out.diskHighEnabled = Boolean(input.diskHighEnabled);
      }
      if (input.cpuThreshold !== void 0) {
        out.cpuThreshold = optInt(input.cpuThreshold, "cpuThreshold", 1, 100);
      }
      if (input.cpuCriticalThreshold !== void 0) {
        out.cpuCriticalThreshold = optInt(input.cpuCriticalThreshold, "cpuCriticalThreshold", 1, 100);
      }
      if (input.memThreshold !== void 0) {
        out.memThreshold = optInt(input.memThreshold, "memThreshold", 1, 100);
      }
      if (input.memCriticalThreshold !== void 0) {
        out.memCriticalThreshold = optInt(input.memCriticalThreshold, "memCriticalThreshold", 1, 100);
      }
      if (input.diskThreshold !== void 0) {
        out.diskThreshold = optInt(input.diskThreshold, "diskThreshold", 1, 100);
      }
      if (input.diskCriticalThreshold !== void 0) {
        out.diskCriticalThreshold = optInt(input.diskCriticalThreshold, "diskCriticalThreshold", 1, 100);
      }
      if (input.diskMinTotalMB !== void 0) {
        out.diskMinTotalMB = optInt(input.diskMinTotalMB, "diskMinTotalMB", 0, 1e8);
      }
      if (input.diskIgnoreMounts !== void 0) {
        if (!Array.isArray(input.diskIgnoreMounts)) {
          throw new EventBusProtocolError("diskIgnoreMounts \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
        }
        const seen = /* @__PURE__ */ new Set();
        const mounts = [];
        for (const raw of input.diskIgnoreMounts) {
          const m = reqString(raw, "diskIgnoreMounts[]", 256);
          if (!seen.has(m)) {
            seen.add(m);
            mounts.push(m);
          }
        }
        out.diskIgnoreMounts = mounts;
      }
      if (input.diskRearmCooldownSec !== void 0) {
        out.diskRearmCooldownSec = optInt(input.diskRearmCooldownSec, "diskRearmCooldownSec", 0, 86400 * 30);
      }
      if (input.hysteresisPercent !== void 0) {
        out.hysteresisPercent = optInt(input.hysteresisPercent, "hysteresisPercent", 0, 50);
      }
      if (input.rearmCooldownSec !== void 0) {
        out.rearmCooldownSec = optInt(input.rearmCooldownSec, "rearmCooldownSec", 0, 86400 * 7);
      }
      if (input.emitRecovered !== void 0) {
        out.emitRecovered = Boolean(input.emitRecovered);
      }
      if (input.clientScope !== void 0) {
        if (!isEventProbeClientScope(input.clientScope)) {
          throw new EventBusProtocolError(`clientScope \u5FC5\u987B\u662F ${exports2.EVENT_PROBE_CLIENT_SCOPES.join(" / ")}`);
        }
        out.clientScope = input.clientScope;
      }
      if (input.clientIds !== void 0) {
        if (!Array.isArray(input.clientIds)) {
          throw new EventBusProtocolError("clientIds \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
        }
        const seen = /* @__PURE__ */ new Set();
        const list = [];
        for (const raw of input.clientIds) {
          const id = reqString(raw, "clientIds[]", 128);
          if (!seen.has(id)) {
            seen.add(id);
            list.push(id);
          }
        }
        out.clientIds = list;
      }
      if (input.systemRetentionDays !== void 0) {
        out.systemRetentionDays = optInt(input.systemRetentionDays, "systemRetentionDays", 1, 365);
      }
      if (input.defaultRetentionDays !== void 0) {
        out.defaultRetentionDays = optInt(input.defaultRetentionDays, "defaultRetentionDays", 1, 365);
      }
      return out;
    }
    function parsePruneEventsInput(value) {
      if (value === void 0 || value === null)
        return {};
      const input = assertPlainObject(value, "\u6E05\u7406\u5386\u53F2\u4E8B\u4EF6\u8BF7\u6C42");
      const domain = optString(input.domain, "domain", exports2.EVENT_BUS_LIMITS.DOMAIN_MAX_LENGTH, DOMAIN_RE);
      const type = optString(input.type, "type", exports2.EVENT_BUS_LIMITS.TYPE_MAX_LENGTH, TYPE_RE);
      const beforeDays = optInt(input.beforeDays, "beforeDays", 0, 3650);
      return {
        ...domain !== void 0 ? { domain } : {},
        ...type !== void 0 ? { type } : {},
        ...beforeDays !== void 0 ? { beforeDays } : {}
      };
    }
    function isEventCatalogTargetType(value) {
      return typeof value === "string" && exports2.EVENT_CATALOG_TARGET_TYPES.includes(value);
    }
    function parseUpsertEventAnnotationInput(value) {
      const input = assertPlainObject(value, "\u66F4\u65B0\u76EE\u5F55\u5907\u6CE8\u8BF7\u6C42");
      if (!isEventCatalogTargetType(input.targetType)) {
        throw new EventBusProtocolError(`targetType \u5FC5\u987B\u662F ${exports2.EVENT_CATALOG_TARGET_TYPES.join(" / ")}`);
      }
      const targetKey = reqString(input.targetKey, "targetKey", 256);
      if (typeof input.description !== "string") {
        throw new EventBusProtocolError("description \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      }
      const description = input.description.trim();
      if (description.length > 500) {
        throw new EventBusProtocolError("description \u957F\u5EA6\u4E0D\u5F97\u8D85\u8FC7 500 \u5B57\u7B26");
      }
      const keepEmpty = input.keepEmpty === void 0 ? void 0 : Boolean(input.keepEmpty);
      return {
        targetType: input.targetType,
        targetKey,
        description,
        ...keepEmpty !== void 0 ? { keepEmpty } : {}
      };
    }
  }
});

// ../shared/dist/llm-provider.js
var require_llm_provider = __commonJS({
  "../shared/dist/llm-provider.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.LlmProviderProtocolError = exports2.LLM_PROVIDER_LIMITS = exports2.LLM_PROVIDER_ERROR_CODES = exports2.LLM_REASONING_EFFORTS = exports2.LLM_PROTOCOLS = exports2.LLM_MODEL_TIERS = void 0;
    exports2.parseLlmModelProfileCreateInput = parseLlmModelProfileCreateInput;
    exports2.parseLlmModelProfileUpdateInput = parseLlmModelProfileUpdateInput;
    exports2.LLM_MODEL_TIERS = [
      "small",
      "balanced",
      "strong",
      "local"
    ];
    exports2.LLM_PROTOCOLS = ["openai-compatible", "anthropic"];
    exports2.LLM_REASONING_EFFORTS = [
      "none",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh"
    ];
    exports2.LLM_PROVIDER_ERROR_CODES = {
      INVALID_INPUT: "LLM_PROVIDER_INVALID_INPUT",
      NOT_FOUND: "LLM_PROVIDER_NOT_FOUND",
      SLUG_CONFLICT: "LLM_PROVIDER_SLUG_CONFLICT",
      IN_USE: "LLM_PROVIDER_IN_USE",
      DISABLED: "LLM_PROVIDER_DISABLED",
      KEY_UNAVAILABLE: "LLM_PROVIDER_KEY_UNAVAILABLE",
      PROXY_INVALID: "LLM_PROVIDER_PROXY_INVALID",
      TEST_FAILED: "LLM_PROVIDER_TEST_FAILED",
      ADMIN_REQUIRED: "LLM_PROVIDER_ADMIN_REQUIRED"
    };
    exports2.LLM_PROVIDER_LIMITS = {
      slugPattern: /^[a-z][a-z0-9_-]{0,31}$/,
      maxSlugLength: 32,
      maxNameLength: 80,
      maxModelLength: 160,
      maxBaseUrlLength: 2048,
      maxApiKeyLength: 1024,
      minTimeoutMs: 1e3,
      maxTimeoutMs: 3e5,
      defaultTimeoutMs: 6e4,
      minOutputTokens: 64,
      maxOutputTokens: 128e3,
      defaultMaxOutputTokens: 4096
    };
    var LlmProviderProtocolError = class extends Error {
      code = exports2.LLM_PROVIDER_ERROR_CODES.INVALID_INPUT;
      constructor(message) {
        super(message);
        this.name = "LlmProviderProtocolError";
      }
    };
    exports2.LlmProviderProtocolError = LlmProviderProtocolError;
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function rejectUnknownKeys(value, allowed, context) {
      for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
          throw new LlmProviderProtocolError(`${context} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function hasControlChars(value) {
      for (const ch of value) {
        const code = ch.codePointAt(0) ?? 0;
        if (code <= 31 || code === 127)
          return true;
      }
      return false;
    }
    function parseRequiredString(raw, field, maxLen) {
      if (typeof raw !== "string") {
        throw new LlmProviderProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim();
      if (!trimmed) {
        throw new LlmProviderProtocolError(`${field} \u4E0D\u80FD\u4E3A\u7A7A`);
      }
      if (trimmed.length > maxLen) {
        throw new LlmProviderProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      if (hasControlChars(trimmed)) {
        throw new LlmProviderProtocolError(`${field} \u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseSlug(raw) {
      const slug = parseRequiredString(raw, "slug", exports2.LLM_PROVIDER_LIMITS.maxSlugLength);
      if (!exports2.LLM_PROVIDER_LIMITS.slugPattern.test(slug) || slug.includes("__")) {
        throw new LlmProviderProtocolError("slug \u5FC5\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4EC5\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u77ED\u6A2A\u7EBF\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B '__'");
      }
      return slug;
    }
    function parseTier(raw) {
      if (typeof raw !== "string" || !exports2.LLM_MODEL_TIERS.includes(raw)) {
        throw new LlmProviderProtocolError(`tier \u5FC5\u987B\u662F ${exports2.LLM_MODEL_TIERS.join(" / ")} \u4E4B\u4E00`);
      }
      return raw;
    }
    function parseProtocol(raw) {
      if (typeof raw !== "string" || !exports2.LLM_PROTOCOLS.includes(raw)) {
        throw new LlmProviderProtocolError(`protocol \u5FC5\u987B\u662F ${exports2.LLM_PROTOCOLS.join(" / ")} \u4E4B\u4E00`);
      }
      return raw;
    }
    function parseBaseUrl(raw) {
      const urlStr = parseRequiredString(raw, "baseUrl", exports2.LLM_PROVIDER_LIMITS.maxBaseUrlLength);
      let parsed;
      try {
        parsed = new URL(urlStr);
      } catch {
        throw new LlmProviderProtocolError("baseUrl \u4E0D\u662F\u5408\u6CD5 URL");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new LlmProviderProtocolError("baseUrl \u4EC5\u652F\u6301 http/https");
      }
      if (parsed.username !== "" || parsed.password !== "") {
        throw new LlmProviderProtocolError("baseUrl \u4E0D\u5F97\u5305\u542B userinfo");
      }
      return urlStr.replace(/\/+$/, "");
    }
    function parseOptionalNullableString(raw, field, maxLen) {
      if (raw === void 0)
        return void 0;
      if (raw === null)
        return null;
      if (typeof raw !== "string") {
        throw new LlmProviderProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null`);
      }
      const trimmed = raw.trim();
      if (!trimmed)
        return null;
      if (trimmed.length > maxLen) {
        throw new LlmProviderProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      if (hasControlChars(trimmed)) {
        throw new LlmProviderProtocolError(`${field} \u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseTimeoutMs(raw) {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < exports2.LLM_PROVIDER_LIMITS.minTimeoutMs || raw > exports2.LLM_PROVIDER_LIMITS.maxTimeoutMs) {
        throw new LlmProviderProtocolError(`timeoutMs \u5FC5\u987B\u662F ${exports2.LLM_PROVIDER_LIMITS.minTimeoutMs}-${exports2.LLM_PROVIDER_LIMITS.maxTimeoutMs} \u7684\u6574\u6570`);
      }
      return raw;
    }
    function parseMaxOutputTokens(raw) {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < exports2.LLM_PROVIDER_LIMITS.minOutputTokens || raw > exports2.LLM_PROVIDER_LIMITS.maxOutputTokens) {
        throw new LlmProviderProtocolError(`maxOutputTokens \u5FC5\u987B\u662F ${exports2.LLM_PROVIDER_LIMITS.minOutputTokens}-${exports2.LLM_PROVIDER_LIMITS.maxOutputTokens} \u7684\u6574\u6570`);
      }
      return raw;
    }
    function parseTemperature(raw) {
      if (raw === null)
        return null;
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 2) {
        throw new LlmProviderProtocolError("temperature \u5FC5\u987B\u662F 0\u20132 \u4E4B\u95F4\u7684\u6570\u503C\u6216 null");
      }
      return raw;
    }
    function parseReasoningEffort(raw) {
      if (raw === null)
        return null;
      if (typeof raw !== "string" || !exports2.LLM_REASONING_EFFORTS.includes(raw)) {
        throw new LlmProviderProtocolError(`reasoningEffort \u5FC5\u987B\u662F ${exports2.LLM_REASONING_EFFORTS.join(" / ")} \u6216 null`);
      }
      return raw;
    }
    var CREATE_ALLOWED = [
      "slug",
      "name",
      "tier",
      "protocol",
      "baseUrl",
      "model",
      "apiKey",
      "proxyId",
      "timeoutMs",
      "maxOutputTokens",
      "temperature",
      "reasoningEffort",
      "enabled"
    ];
    var UPDATE_ALLOWED = [
      "name",
      "tier",
      "protocol",
      "baseUrl",
      "model",
      "apiKey",
      "proxyId",
      "timeoutMs",
      "maxOutputTokens",
      "temperature",
      "reasoningEffort",
      "enabled"
    ];
    function parseLlmModelProfileCreateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new LlmProviderProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, CREATE_ALLOWED, "llmProvider.create");
      const result = {
        slug: parseSlug(raw.slug),
        name: parseRequiredString(raw.name, "name", exports2.LLM_PROVIDER_LIMITS.maxNameLength),
        tier: raw.tier === void 0 ? "small" : parseTier(raw.tier),
        protocol: raw.protocol === void 0 ? "openai-compatible" : parseProtocol(raw.protocol),
        baseUrl: parseBaseUrl(raw.baseUrl),
        model: parseRequiredString(raw.model, "model", exports2.LLM_PROVIDER_LIMITS.maxModelLength)
      };
      if (raw.apiKey !== void 0) {
        result.apiKey = parseOptionalNullableString(raw.apiKey, "apiKey", exports2.LLM_PROVIDER_LIMITS.maxApiKeyLength);
      }
      if (raw.proxyId !== void 0) {
        result.proxyId = parseOptionalNullableString(raw.proxyId, "proxyId", 128);
      }
      if (raw.timeoutMs !== void 0) {
        result.timeoutMs = parseTimeoutMs(raw.timeoutMs);
      }
      if (raw.maxOutputTokens !== void 0) {
        result.maxOutputTokens = parseMaxOutputTokens(raw.maxOutputTokens);
      }
      if (raw.temperature !== void 0) {
        result.temperature = parseTemperature(raw.temperature);
      }
      if (raw.reasoningEffort !== void 0) {
        result.reasoningEffort = parseReasoningEffort(raw.reasoningEffort);
      }
      if (raw.enabled !== void 0) {
        if (typeof raw.enabled !== "boolean") {
          throw new LlmProviderProtocolError("enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        result.enabled = raw.enabled;
      }
      return result;
    }
    function parseLlmModelProfileUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new LlmProviderProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, UPDATE_ALLOWED, "llmProvider.update");
      if (Object.keys(raw).length === 0) {
        throw new LlmProviderProtocolError("\u66F4\u65B0\u5B57\u6BB5\u4E0D\u80FD\u4E3A\u7A7A");
      }
      const result = {};
      if (raw.name !== void 0) {
        result.name = parseRequiredString(raw.name, "name", exports2.LLM_PROVIDER_LIMITS.maxNameLength);
      }
      if (raw.tier !== void 0)
        result.tier = parseTier(raw.tier);
      if (raw.protocol !== void 0)
        result.protocol = parseProtocol(raw.protocol);
      if (raw.baseUrl !== void 0)
        result.baseUrl = parseBaseUrl(raw.baseUrl);
      if (raw.model !== void 0) {
        result.model = parseRequiredString(raw.model, "model", exports2.LLM_PROVIDER_LIMITS.maxModelLength);
      }
      if (raw.apiKey !== void 0) {
        result.apiKey = parseOptionalNullableString(raw.apiKey, "apiKey", exports2.LLM_PROVIDER_LIMITS.maxApiKeyLength);
      }
      if (raw.proxyId !== void 0) {
        result.proxyId = parseOptionalNullableString(raw.proxyId, "proxyId", 128);
      }
      if (raw.timeoutMs !== void 0) {
        result.timeoutMs = parseTimeoutMs(raw.timeoutMs);
      }
      if (raw.maxOutputTokens !== void 0) {
        result.maxOutputTokens = parseMaxOutputTokens(raw.maxOutputTokens);
      }
      if (raw.temperature !== void 0) {
        result.temperature = parseTemperature(raw.temperature);
      }
      if (raw.reasoningEffort !== void 0) {
        result.reasoningEffort = parseReasoningEffort(raw.reasoningEffort);
      }
      if (raw.enabled !== void 0) {
        if (typeof raw.enabled !== "boolean") {
          throw new LlmProviderProtocolError("enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        result.enabled = raw.enabled;
      }
      return result;
    }
  }
});

// ../shared/dist/builtin-agent.js
var require_builtin_agent = __commonJS({
  "../shared/dist/builtin-agent.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY = exports2.DEFAULT_BUILTIN_AGENT_BUDGET = exports2.DEFAULT_BUILTIN_AGENT_TOOL_POLICY = exports2.BuiltinAgentProtocolError = exports2.BUILTIN_AGENT_LIMITS = exports2.BUILTIN_AGENT_ERROR_CODES = exports2.BUILTIN_AGENT_SCOPES = void 0;
    exports2.validateCronExpression = validateCronExpression;
    exports2.parseBuiltinAgentToolPolicy = parseBuiltinAgentToolPolicy;
    exports2.parseBuiltinAgentBudget = parseBuiltinAgentBudget;
    exports2.parseBuiltinAgentEscalationPolicy = parseBuiltinAgentEscalationPolicy;
    exports2.parseBuiltinAgentSpecCreateInput = parseBuiltinAgentSpecCreateInput;
    exports2.parseBuiltinAgentSpecUpdateInput = parseBuiltinAgentSpecUpdateInput;
    exports2.parseBuiltinAgentStateSetInput = parseBuiltinAgentStateSetInput;
    exports2.parseBuiltinAgentTriggerInput = parseBuiltinAgentTriggerInput;
    exports2.parseBuiltinAgentSteerInput = parseBuiltinAgentSteerInput;
    exports2.BUILTIN_AGENT_SCOPES = ["machine", "global"];
    exports2.BUILTIN_AGENT_ERROR_CODES = {
      INVALID_INPUT: "BUILTIN_AGENT_INVALID_INPUT",
      NOT_FOUND: "BUILTIN_AGENT_NOT_FOUND",
      SLUG_CONFLICT: "BUILTIN_AGENT_SLUG_CONFLICT",
      MODEL_NOT_FOUND: "BUILTIN_AGENT_MODEL_NOT_FOUND",
      CLIENT_UNKNOWN: "BUILTIN_AGENT_CLIENT_UNKNOWN",
      IN_USE: "BUILTIN_AGENT_IN_USE",
      STATE_LIMIT_EXCEEDED: "BUILTIN_AGENT_STATE_LIMIT_EXCEEDED",
      CONCURRENCY_EXCEEDED: "BUILTIN_AGENT_CONCURRENCY_EXCEEDED"
    };
    exports2.BUILTIN_AGENT_LIMITS = {
      slugPattern: /^[a-z][a-z0-9_-]{0,47}$/,
      maxSlugLength: 48,
      maxNameLength: 80,
      maxDescriptionLength: 500,
      maxSystemPromptLength: 32e3,
      maxMcpToolPatterns: 64,
      maxMcpToolPatternLength: 96,
      maxStateKeys: 64,
      maxStateKeyLength: 64,
      stateKeyPattern: /^[a-zA-Z0-9._:-]{1,64}$/,
      maxStateValueBytes: 16 * 1024,
      defaultMaxSteps: 15,
      minMaxSteps: 1,
      maxMaxSteps: 50,
      defaultMaxDurationSec: 300,
      minMaxDurationSec: 10,
      maxMaxDurationSec: 3600,
      defaultMaxToolOutputBytes: 8192,
      minMaxToolOutputBytes: 512,
      maxMaxToolOutputBytes: 65536,
      defaultMaxConsecutiveErrors: 3,
      minMaxConsecutiveErrors: 1,
      maxMaxConsecutiveErrors: 10,
      defaultGlobalConcurrency: 4
    };
    var BuiltinAgentProtocolError = class extends Error {
      code = exports2.BUILTIN_AGENT_ERROR_CODES.INVALID_INPUT;
      constructor(message) {
        super(message);
        this.name = "BuiltinAgentProtocolError";
      }
    };
    exports2.BuiltinAgentProtocolError = BuiltinAgentProtocolError;
    exports2.DEFAULT_BUILTIN_AGENT_TOOL_POLICY = {
      allowExec: false,
      allowFiles: false,
      allowFeatures: true,
      allowNotify: false,
      allowProposeScript: true,
      mcpTools: []
    };
    exports2.DEFAULT_BUILTIN_AGENT_BUDGET = {
      maxSteps: exports2.BUILTIN_AGENT_LIMITS.defaultMaxSteps,
      maxDurationSec: exports2.BUILTIN_AGENT_LIMITS.defaultMaxDurationSec,
      maxToolOutputBytes: exports2.BUILTIN_AGENT_LIMITS.defaultMaxToolOutputBytes,
      maxConsecutiveErrors: exports2.BUILTIN_AGENT_LIMITS.defaultMaxConsecutiveErrors
    };
    exports2.DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY = {
      emitEventBus: true,
      notifyChannelSlug: null,
      escalateOnFailure: true,
      escalateOnInputRequired: true
    };
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function rejectUnknownKeys(value, allowed, context) {
      for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
          throw new BuiltinAgentProtocolError(`${context} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function parseRequiredString(raw, field, maxLen) {
      if (typeof raw !== "string") {
        throw new BuiltinAgentProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim();
      if (!trimmed) {
        throw new BuiltinAgentProtocolError(`${field} \u4E0D\u80FD\u4E3A\u7A7A`);
      }
      if (trimmed.length > maxLen) {
        throw new BuiltinAgentProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseOptionalString(raw, field, maxLen) {
      if (typeof raw !== "string") {
        throw new BuiltinAgentProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim();
      if (trimmed.length > maxLen) {
        throw new BuiltinAgentProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseNullableId(raw, field, maxLen = 128) {
      if (raw === void 0)
        return void 0;
      if (raw === null)
        return null;
      if (typeof raw !== "string") {
        throw new BuiltinAgentProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6216 null`);
      }
      const trimmed = raw.trim();
      if (!trimmed)
        return null;
      if (trimmed.length > maxLen) {
        throw new BuiltinAgentProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseSlug(raw) {
      const slug = parseRequiredString(raw, "slug", exports2.BUILTIN_AGENT_LIMITS.maxSlugLength);
      if (!exports2.BUILTIN_AGENT_LIMITS.slugPattern.test(slug) || slug.includes("__")) {
        throw new BuiltinAgentProtocolError("slug \u5FC5\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4EC5\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u77ED\u6A2A\u7EBF\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B '__'");
      }
      return slug;
    }
    function parseScope(raw) {
      if (typeof raw !== "string" || !exports2.BUILTIN_AGENT_SCOPES.includes(raw)) {
        throw new BuiltinAgentProtocolError("scope \u5FC5\u987B\u662F machine \u6216 global");
      }
      return raw;
    }
    function parseIntInRange(raw, field, min, max) {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > max) {
        throw new BuiltinAgentProtocolError(`${field} \u5FC5\u987B\u662F ${min}-${max} \u7684\u6574\u6570`);
      }
      return raw;
    }
    function validateCronExpression(raw) {
      const trimmed = raw.trim().replace(/\s+/g, " ");
      const parts = trimmed.split(" ");
      if (parts.length !== 5) {
        throw new BuiltinAgentProtocolError("scheduleCron \u5FC5\u987B\u662F\u6807\u51C6 5 \u6BB5\u683C\u5F0F\uFF08\u5206 \u65F6 \u65E5 \u6708 \u5468\uFF09");
      }
      const ranges = [
        [0, 59, "\u5206\u949F"],
        [0, 23, "\u5C0F\u65F6"],
        [1, 31, "\u65E5"],
        [1, 12, "\u6708"],
        [0, 7, "\u5468"]
      ];
      for (let i = 0; i < 5; i++) {
        const field = parts[i] ?? "";
        const [min, max, label] = ranges[i];
        const segments = field.split(",");
        for (const seg of segments) {
          if (!seg) {
            throw new BuiltinAgentProtocolError(`Cron ${label}\u5B57\u6BB5\u683C\u5F0F\u65E0\u6548`);
          }
          const stepParts = seg.split("/");
          if (stepParts.length > 2) {
            throw new BuiltinAgentProtocolError(`Cron ${label}\u5B57\u6BB5\u6B65\u957F\u683C\u5F0F\u65E0\u6548`);
          }
          const base = stepParts[0];
          const stepStr = stepParts[1];
          if (stepStr !== void 0) {
            const step = Number(stepStr);
            if (!Number.isInteger(step) || step < 1 || step > max) {
              throw new BuiltinAgentProtocolError(`Cron ${label}\u6B65\u957F\u8D85\u51FA\u8303\u56F4`);
            }
          }
          if (base === "*")
            continue;
          const rangeParts = base.split("-");
          if (rangeParts.length > 2) {
            throw new BuiltinAgentProtocolError(`Cron ${label}\u8303\u56F4\u683C\u5F0F\u65E0\u6548`);
          }
          for (const numStr of rangeParts) {
            if (!/^\d+$/.test(numStr)) {
              throw new BuiltinAgentProtocolError(`Cron ${label}\u4EC5\u652F\u6301\u6570\u5B57\u4E0E *`);
            }
            const num = Number(numStr);
            if (num < min || num > max) {
              throw new BuiltinAgentProtocolError(`Cron ${label}\u6570\u503C\u5FC5\u987B\u5728 ${min}-${max} \u4E4B\u95F4`);
            }
          }
          if (rangeParts.length === 2) {
            const start = Number(rangeParts[0]);
            const end = Number(rangeParts[1]);
            if (start > end) {
              throw new BuiltinAgentProtocolError(`Cron ${label}\u8D77\u59CB\u503C\u4E0D\u80FD\u5927\u4E8E\u7ED3\u675F\u503C`);
            }
          }
        }
      }
      return trimmed;
    }
    function parseBuiltinAgentToolPolicy(raw, base = exports2.DEFAULT_BUILTIN_AGENT_TOOL_POLICY) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("toolPolicy \u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, [
        "allowExec",
        "allowFiles",
        "allowFeatures",
        "allowNotify",
        "allowProposeScript",
        "mcpTools"
      ], "toolPolicy");
      const next = { ...base, mcpTools: [...base.mcpTools] };
      for (const flag of [
        "allowExec",
        "allowFiles",
        "allowFeatures",
        "allowNotify",
        "allowProposeScript"
      ]) {
        if (raw[flag] !== void 0) {
          if (typeof raw[flag] !== "boolean") {
            throw new BuiltinAgentProtocolError(`toolPolicy.${flag} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
          }
          next[flag] = raw[flag];
        }
      }
      if (raw.mcpTools !== void 0) {
        if (!Array.isArray(raw.mcpTools) || raw.mcpTools.length > exports2.BUILTIN_AGENT_LIMITS.maxMcpToolPatterns) {
          throw new BuiltinAgentProtocolError(`toolPolicy.mcpTools \u5FC5\u987B\u662F\u4E0D\u8D85\u8FC7 ${exports2.BUILTIN_AGENT_LIMITS.maxMcpToolPatterns} \u9879\u7684\u6570\u7EC4`);
        }
        const patterns = [];
        for (const item of raw.mcpTools) {
          const pattern = parseRequiredString(item, "toolPolicy.mcpTools[]", exports2.BUILTIN_AGENT_LIMITS.maxMcpToolPatternLength);
          if (!patterns.includes(pattern))
            patterns.push(pattern);
        }
        next.mcpTools = patterns;
      }
      return next;
    }
    function parseBuiltinAgentBudget(raw, base = exports2.DEFAULT_BUILTIN_AGENT_BUDGET) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("budget \u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, [
        "maxSteps",
        "maxDurationSec",
        "maxToolOutputBytes",
        "maxConsecutiveErrors"
      ], "budget");
      return {
        maxSteps: raw.maxSteps === void 0 ? base.maxSteps : parseIntInRange(raw.maxSteps, "budget.maxSteps", exports2.BUILTIN_AGENT_LIMITS.minMaxSteps, exports2.BUILTIN_AGENT_LIMITS.maxMaxSteps),
        maxDurationSec: raw.maxDurationSec === void 0 ? base.maxDurationSec : parseIntInRange(raw.maxDurationSec, "budget.maxDurationSec", exports2.BUILTIN_AGENT_LIMITS.minMaxDurationSec, exports2.BUILTIN_AGENT_LIMITS.maxMaxDurationSec),
        maxToolOutputBytes: raw.maxToolOutputBytes === void 0 ? base.maxToolOutputBytes : parseIntInRange(raw.maxToolOutputBytes, "budget.maxToolOutputBytes", exports2.BUILTIN_AGENT_LIMITS.minMaxToolOutputBytes, exports2.BUILTIN_AGENT_LIMITS.maxMaxToolOutputBytes),
        maxConsecutiveErrors: raw.maxConsecutiveErrors === void 0 ? base.maxConsecutiveErrors : parseIntInRange(raw.maxConsecutiveErrors, "budget.maxConsecutiveErrors", exports2.BUILTIN_AGENT_LIMITS.minMaxConsecutiveErrors, exports2.BUILTIN_AGENT_LIMITS.maxMaxConsecutiveErrors)
      };
    }
    function parseBuiltinAgentEscalationPolicy(raw, base = exports2.DEFAULT_BUILTIN_AGENT_ESCALATION_POLICY) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("escalationPolicy \u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, [
        "emitEventBus",
        "notifyChannelSlug",
        "escalateOnFailure",
        "escalateOnInputRequired"
      ], "escalationPolicy");
      const next = { ...base };
      for (const flag of [
        "emitEventBus",
        "escalateOnFailure",
        "escalateOnInputRequired"
      ]) {
        if (raw[flag] !== void 0) {
          if (typeof raw[flag] !== "boolean") {
            throw new BuiltinAgentProtocolError(`escalationPolicy.${flag} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
          }
          next[flag] = raw[flag];
        }
      }
      if (raw.notifyChannelSlug !== void 0) {
        next.notifyChannelSlug = parseNullableId(raw.notifyChannelSlug, "escalationPolicy.notifyChannelSlug", 32) ?? null;
      }
      return next;
    }
    var CREATE_ALLOWED = [
      "slug",
      "name",
      "description",
      "scope",
      "targetClientId",
      "scriptRunnerClientId",
      "modelProfileId",
      "fallbackModelProfileId",
      "systemPrompt",
      "toolPolicy",
      "budget",
      "escalationPolicy",
      "scheduleCron",
      "scheduleEnabled",
      "enabled"
    ];
    var UPDATE_ALLOWED = [
      "name",
      "description",
      "scope",
      "targetClientId",
      "scriptRunnerClientId",
      "modelProfileId",
      "fallbackModelProfileId",
      "systemPrompt",
      "toolPolicy",
      "budget",
      "escalationPolicy",
      "scheduleCron",
      "scheduleEnabled",
      "enabled"
    ];
    function parseBuiltinAgentSpecCreateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, CREATE_ALLOWED, "builtinAgent.create");
      const scope = raw.scope === void 0 ? "machine" : parseScope(raw.scope);
      const targetClientId = parseNullableId(raw.targetClientId, "targetClientId");
      if (scope === "machine" && !targetClientId) {
        throw new BuiltinAgentProtocolError("machine \u4F5C\u7528\u57DF\u7684\u7279\u5316\u5B50 Agent \u5FC5\u987B\u6307\u5B9A targetClientId");
      }
      const scheduleCronRaw = parseNullableId(raw.scheduleCron, "scheduleCron", 64);
      const scheduleCron = scheduleCronRaw && scheduleCronRaw !== null ? validateCronExpression(scheduleCronRaw) : scheduleCronRaw;
      const scheduleEnabled = raw.scheduleEnabled === void 0 ? false : Boolean(raw.scheduleEnabled);
      if (raw.scheduleEnabled !== void 0 && typeof raw.scheduleEnabled !== "boolean") {
        throw new BuiltinAgentProtocolError("scheduleEnabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
      }
      if (scheduleEnabled && !scheduleCron) {
        throw new BuiltinAgentProtocolError("\u5F00\u542F\u5B9A\u65F6\u8C03\u5EA6\u65F6\u5FC5\u987B\u63D0\u4F9B\u6709\u6548 scheduleCron");
      }
      const result = {
        slug: parseSlug(raw.slug),
        name: parseRequiredString(raw.name, "name", exports2.BUILTIN_AGENT_LIMITS.maxNameLength),
        scope,
        modelProfileId: parseRequiredString(raw.modelProfileId, "modelProfileId", 128)
      };
      if (raw.description !== void 0) {
        result.description = parseOptionalString(raw.description, "description", exports2.BUILTIN_AGENT_LIMITS.maxDescriptionLength);
      }
      if (targetClientId !== void 0)
        result.targetClientId = targetClientId;
      if (raw.scriptRunnerClientId !== void 0) {
        result.scriptRunnerClientId = parseNullableId(raw.scriptRunnerClientId, "scriptRunnerClientId");
      }
      if (raw.fallbackModelProfileId !== void 0) {
        result.fallbackModelProfileId = parseNullableId(raw.fallbackModelProfileId, "fallbackModelProfileId");
      }
      if (raw.systemPrompt !== void 0) {
        result.systemPrompt = parseOptionalString(raw.systemPrompt, "systemPrompt", exports2.BUILTIN_AGENT_LIMITS.maxSystemPromptLength);
      }
      if (raw.toolPolicy !== void 0) {
        result.toolPolicy = parseBuiltinAgentToolPolicy(raw.toolPolicy);
      }
      if (raw.budget !== void 0) {
        result.budget = parseBuiltinAgentBudget(raw.budget);
      }
      if (raw.escalationPolicy !== void 0) {
        result.escalationPolicy = parseBuiltinAgentEscalationPolicy(raw.escalationPolicy);
      }
      if (scheduleCron !== void 0)
        result.scheduleCron = scheduleCron;
      if (raw.scheduleEnabled !== void 0)
        result.scheduleEnabled = scheduleEnabled;
      if (raw.enabled !== void 0) {
        if (typeof raw.enabled !== "boolean") {
          throw new BuiltinAgentProtocolError("enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        result.enabled = raw.enabled;
      }
      return result;
    }
    function parseBuiltinAgentSpecUpdateInput(raw) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, UPDATE_ALLOWED, "builtinAgent.update");
      if (Object.keys(raw).length === 0) {
        throw new BuiltinAgentProtocolError("\u66F4\u65B0\u5B57\u6BB5\u4E0D\u80FD\u4E3A\u7A7A");
      }
      const result = {};
      if (raw.name !== void 0) {
        result.name = parseRequiredString(raw.name, "name", exports2.BUILTIN_AGENT_LIMITS.maxNameLength);
      }
      if (raw.description !== void 0) {
        result.description = parseOptionalString(raw.description, "description", exports2.BUILTIN_AGENT_LIMITS.maxDescriptionLength);
      }
      if (raw.scope !== void 0)
        result.scope = parseScope(raw.scope);
      if (raw.targetClientId !== void 0) {
        result.targetClientId = parseNullableId(raw.targetClientId, "targetClientId");
      }
      if (raw.scriptRunnerClientId !== void 0) {
        result.scriptRunnerClientId = parseNullableId(raw.scriptRunnerClientId, "scriptRunnerClientId");
      }
      if (raw.modelProfileId !== void 0) {
        result.modelProfileId = parseRequiredString(raw.modelProfileId, "modelProfileId", 128);
      }
      if (raw.fallbackModelProfileId !== void 0) {
        result.fallbackModelProfileId = parseNullableId(raw.fallbackModelProfileId, "fallbackModelProfileId");
      }
      if (raw.systemPrompt !== void 0) {
        result.systemPrompt = parseOptionalString(raw.systemPrompt, "systemPrompt", exports2.BUILTIN_AGENT_LIMITS.maxSystemPromptLength);
      }
      if (raw.toolPolicy !== void 0) {
        result.toolPolicy = parseBuiltinAgentToolPolicy(raw.toolPolicy);
      }
      if (raw.budget !== void 0) {
        result.budget = parseBuiltinAgentBudget(raw.budget);
      }
      if (raw.escalationPolicy !== void 0) {
        result.escalationPolicy = parseBuiltinAgentEscalationPolicy(raw.escalationPolicy);
      }
      if (raw.scheduleCron !== void 0) {
        const c = parseNullableId(raw.scheduleCron, "scheduleCron", 64);
        result.scheduleCron = c ? validateCronExpression(c) : null;
      }
      if (raw.scheduleEnabled !== void 0) {
        if (typeof raw.scheduleEnabled !== "boolean") {
          throw new BuiltinAgentProtocolError("scheduleEnabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        result.scheduleEnabled = raw.scheduleEnabled;
      }
      if (raw.enabled !== void 0) {
        if (typeof raw.enabled !== "boolean") {
          throw new BuiltinAgentProtocolError("enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        result.enabled = raw.enabled;
      }
      return result;
    }
    function parseBuiltinAgentStateSetInput(raw) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["key", "value"], "builtinAgentState.set");
      const key = parseRequiredString(raw.key, "key", exports2.BUILTIN_AGENT_LIMITS.maxStateKeyLength);
      if (!exports2.BUILTIN_AGENT_LIMITS.stateKeyPattern.test(key)) {
        throw new BuiltinAgentProtocolError("state key \u4EC5\u5141\u8BB8\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u70B9\u3001\u4E0B\u5212\u7EBF\u3001\u5192\u53F7\u548C\u77ED\u6A2A\u7EBF");
      }
      if (raw.value === void 0) {
        throw new BuiltinAgentProtocolError("value \u4E0D\u80FD\u4E3A\u7A7A");
      }
      let encoded;
      try {
        encoded = JSON.stringify(raw.value);
      } catch {
        throw new BuiltinAgentProtocolError("value \u5FC5\u987B\u53EF JSON \u5E8F\u5217\u5316");
      }
      if (new TextEncoder().encode(encoded).byteLength > exports2.BUILTIN_AGENT_LIMITS.maxStateValueBytes) {
        throw new BuiltinAgentProtocolError(`state value \u8D85\u8FC7 ${exports2.BUILTIN_AGENT_LIMITS.maxStateValueBytes} \u5B57\u8282\u4E0A\u9650`);
      }
      return { key, value: raw.value };
    }
    function parseBuiltinAgentTriggerInput(raw) {
      if (raw === void 0 || raw === null)
        return {};
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["message", "intent", "contextId"], "builtinAgent.trigger");
      const result = {};
      if (raw.message !== void 0) {
        result.message = parseRequiredString(raw.message, "message", 16e3);
      }
      if (raw.intent !== void 0) {
        result.intent = parseRequiredString(raw.intent, "intent", 4096);
      }
      if (raw.contextId !== void 0) {
        result.contextId = parseRequiredString(raw.contextId, "contextId", 128);
      }
      return result;
    }
    function parseBuiltinAgentSteerInput(raw) {
      if (!isPlainObject(raw)) {
        throw new BuiltinAgentProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["message"], "builtinAgent.steer");
      return {
        message: parseRequiredString(raw.message, "message", 16e3)
      };
    }
  }
});

// ../shared/dist/solidified-script.js
var require_solidified_script = __commonJS({
  "../shared/dist/solidified-script.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.SolidifiedScriptProtocolError = exports2.SOLIDIFIED_SCRIPT_LIMITS = exports2.SOLIDIFIED_SCRIPT_ERROR_CODES = exports2.SOLIDIFIED_VERIFY_STATUSES = exports2.SOLIDIFIED_SCRIPT_STATUSES = exports2.SOLIDIFIED_SCRIPT_RUNTIMES = void 0;
    exports2.parseSolidifiedScriptProposeInput = parseSolidifiedScriptProposeInput;
    exports2.parseSolidifiedScriptVerifyInput = parseSolidifiedScriptVerifyInput;
    exports2.parseSolidifiedScriptApproveInput = parseSolidifiedScriptApproveInput;
    exports2.parseSolidifiedScriptRollbackInput = parseSolidifiedScriptRollbackInput;
    exports2.parseSolidifiedScriptRunInput = parseSolidifiedScriptRunInput;
    exports2.SOLIDIFIED_SCRIPT_RUNTIMES = [
      "python3",
      "node",
      "bash",
      "powershell"
    ];
    exports2.SOLIDIFIED_SCRIPT_STATUSES = [
      "draft",
      "active",
      "deprecated"
    ];
    exports2.SOLIDIFIED_VERIFY_STATUSES = [
      "unverified",
      "passed",
      "failed"
    ];
    exports2.SOLIDIFIED_SCRIPT_ERROR_CODES = {
      INVALID_INPUT: "SOLIDIFIED_SCRIPT_INVALID_INPUT",
      NOT_FOUND: "SOLIDIFIED_SCRIPT_NOT_FOUND",
      VERSION_NOT_FOUND: "SOLIDIFIED_SCRIPT_VERSION_NOT_FOUND",
      AGENT_NOT_FOUND: "SOLIDIFIED_SCRIPT_AGENT_NOT_FOUND",
      CLIENT_UNKNOWN: "SOLIDIFIED_SCRIPT_CLIENT_UNKNOWN",
      CLIENT_OFFLINE: "SOLIDIFIED_SCRIPT_CLIENT_OFFLINE",
      VERIFY_REQUIRED: "SOLIDIFIED_SCRIPT_VERIFY_REQUIRED",
      NOT_ACTIVE: "SOLIDIFIED_SCRIPT_NOT_ACTIVE",
      EXECUTION_FAILED: "SOLIDIFIED_SCRIPT_EXECUTION_FAILED"
    };
    exports2.SOLIDIFIED_SCRIPT_LIMITS = {
      slugPattern: /^[a-z][a-z0-9_-]{0,47}$/,
      maxSlugLength: 48,
      maxNameLength: 80,
      maxSummaryLength: 500,
      maxChangeNoteLength: 500,
      maxOutputHintLength: 1e3,
      maxSourceBytes: 64 * 1024,
      maxArgsJsonBytes: 16 * 1024,
      maxEvidenceLength: 2048,
      maxTimeoutSec: 300,
      defaultTimeoutSec: 60
    };
    var SolidifiedScriptProtocolError = class extends Error {
      code = exports2.SOLIDIFIED_SCRIPT_ERROR_CODES.INVALID_INPUT;
      constructor(message) {
        super(message);
        this.name = "SolidifiedScriptProtocolError";
      }
    };
    exports2.SolidifiedScriptProtocolError = SolidifiedScriptProtocolError;
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function rejectUnknownKeys(value, allowed, context) {
      for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
          throw new SolidifiedScriptProtocolError(`${context} \u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
        }
      }
    }
    function parseRequiredString(raw, field, maxLen) {
      if (typeof raw !== "string") {
        throw new SolidifiedScriptProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim();
      if (!trimmed) {
        throw new SolidifiedScriptProtocolError(`${field} \u4E0D\u80FD\u4E3A\u7A7A`);
      }
      if (trimmed.length > maxLen) {
        throw new SolidifiedScriptProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseOptionalString(raw, field, maxLen) {
      if (typeof raw !== "string") {
        throw new SolidifiedScriptProtocolError(`${field} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
      }
      const trimmed = raw.trim();
      if (trimmed.length > maxLen) {
        throw new SolidifiedScriptProtocolError(`${field} \u4E0D\u80FD\u8D85\u8FC7 ${maxLen} \u5B57\u7B26`);
      }
      return trimmed;
    }
    function parseSlug(raw) {
      const slug = parseRequiredString(raw, "slug", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxSlugLength);
      if (!exports2.SOLIDIFIED_SCRIPT_LIMITS.slugPattern.test(slug) || slug.includes("__")) {
        throw new SolidifiedScriptProtocolError("slug \u5FC5\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4EC5\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u77ED\u6A2A\u7EBF\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B '__'");
      }
      return slug;
    }
    function parseRuntime(raw) {
      if (typeof raw !== "string" || !exports2.SOLIDIFIED_SCRIPT_RUNTIMES.includes(raw)) {
        throw new SolidifiedScriptProtocolError(`runtime \u5FC5\u987B\u662F ${exports2.SOLIDIFIED_SCRIPT_RUNTIMES.join(" / ")} \u4E4B\u4E00`);
      }
      return raw;
    }
    function parseJsonObject(raw, field, maxBytes) {
      if (!isPlainObject(raw)) {
        throw new SolidifiedScriptProtocolError(`${field} \u5FC5\u987B\u662F JSON \u5BF9\u8C61`);
      }
      let encoded;
      try {
        encoded = JSON.stringify(raw);
      } catch {
        throw new SolidifiedScriptProtocolError(`${field} \u5FC5\u987B\u53EF JSON \u5E8F\u5217\u5316`);
      }
      if (new TextEncoder().encode(encoded).byteLength > maxBytes) {
        throw new SolidifiedScriptProtocolError(`${field} \u8D85\u8FC7 ${maxBytes} \u5B57\u8282\u4E0A\u9650`);
      }
      return raw;
    }
    function parseTimeoutSeconds(raw) {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > exports2.SOLIDIFIED_SCRIPT_LIMITS.maxTimeoutSec) {
        throw new SolidifiedScriptProtocolError(`timeoutSeconds \u5FC5\u987B\u662F 1-${exports2.SOLIDIFIED_SCRIPT_LIMITS.maxTimeoutSec} \u7684\u6574\u6570`);
      }
      return raw;
    }
    function parseVersionNumber(raw, field) {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
        throw new SolidifiedScriptProtocolError(`${field} \u5FC5\u987B\u662F >= 1 \u7684\u6574\u6570`);
      }
      return raw;
    }
    var PROPOSE_ALLOWED = [
      "agentSpecId",
      "slug",
      "name",
      "summary",
      "runnerClientId",
      "runtime",
      "sourceCode",
      "inputSchema",
      "outputHint",
      "verifyArgs",
      "sourceTaskId",
      "changeNote",
      "autoVerify"
    ];
    function parseSolidifiedScriptProposeInput(raw) {
      if (!isPlainObject(raw)) {
        throw new SolidifiedScriptProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, PROPOSE_ALLOWED, "solidifiedScript.propose");
      if (typeof raw.sourceCode !== "string" || raw.sourceCode.trim().length === 0) {
        throw new SolidifiedScriptProtocolError("sourceCode \u4E0D\u80FD\u4E3A\u7A7A");
      }
      if (new TextEncoder().encode(raw.sourceCode).byteLength > exports2.SOLIDIFIED_SCRIPT_LIMITS.maxSourceBytes) {
        throw new SolidifiedScriptProtocolError(`sourceCode \u8D85\u8FC7 ${exports2.SOLIDIFIED_SCRIPT_LIMITS.maxSourceBytes} \u5B57\u8282\u4E0A\u9650`);
      }
      const result = {
        agentSpecId: parseRequiredString(raw.agentSpecId, "agentSpecId", 128),
        slug: parseSlug(raw.slug),
        name: parseRequiredString(raw.name, "name", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxNameLength),
        runtime: parseRuntime(raw.runtime),
        sourceCode: raw.sourceCode
      };
      if (raw.summary !== void 0) {
        result.summary = parseOptionalString(raw.summary, "summary", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxSummaryLength);
      }
      if (raw.runnerClientId !== void 0) {
        result.runnerClientId = parseRequiredString(raw.runnerClientId, "runnerClientId", 128);
      }
      if (raw.inputSchema !== void 0) {
        result.inputSchema = parseJsonObject(raw.inputSchema, "inputSchema", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes);
      }
      if (raw.outputHint !== void 0) {
        result.outputHint = parseOptionalString(raw.outputHint, "outputHint", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxOutputHintLength);
      }
      if (raw.verifyArgs !== void 0) {
        result.verifyArgs = parseJsonObject(raw.verifyArgs, "verifyArgs", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes);
      }
      if (raw.sourceTaskId !== void 0) {
        result.sourceTaskId = raw.sourceTaskId === null ? null : parseRequiredString(raw.sourceTaskId, "sourceTaskId", 128);
      }
      if (raw.changeNote !== void 0) {
        result.changeNote = parseOptionalString(raw.changeNote, "changeNote", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxChangeNoteLength);
      }
      if (raw.autoVerify !== void 0) {
        if (typeof raw.autoVerify !== "boolean") {
          throw new SolidifiedScriptProtocolError("autoVerify \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        }
        result.autoVerify = raw.autoVerify;
      }
      return result;
    }
    function parseSolidifiedScriptVerifyInput(raw) {
      if (raw === void 0 || raw === null)
        return {};
      if (!isPlainObject(raw)) {
        throw new SolidifiedScriptProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["version", "args", "timeoutSeconds"], "solidifiedScript.verify");
      const result = {};
      if (raw.version !== void 0) {
        result.version = parseVersionNumber(raw.version, "version");
      }
      if (raw.args !== void 0) {
        result.args = parseJsonObject(raw.args, "args", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes);
      }
      if (raw.timeoutSeconds !== void 0) {
        result.timeoutSeconds = parseTimeoutSeconds(raw.timeoutSeconds);
      }
      return result;
    }
    function parseSolidifiedScriptApproveInput(raw) {
      if (raw === void 0 || raw === null)
        return {};
      if (!isPlainObject(raw)) {
        throw new SolidifiedScriptProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["version"], "solidifiedScript.approve");
      const result = {};
      if (raw.version !== void 0) {
        result.version = parseVersionNumber(raw.version, "version");
      }
      return result;
    }
    function parseSolidifiedScriptRollbackInput(raw) {
      if (!isPlainObject(raw)) {
        throw new SolidifiedScriptProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["targetVersion"], "solidifiedScript.rollback");
      return {
        targetVersion: parseVersionNumber(raw.targetVersion, "targetVersion")
      };
    }
    function parseSolidifiedScriptRunInput(raw) {
      if (raw === void 0 || raw === null)
        return {};
      if (!isPlainObject(raw)) {
        throw new SolidifiedScriptProtocolError("\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      rejectUnknownKeys(raw, ["args", "timeoutSeconds"], "solidifiedScript.run");
      const result = {};
      if (raw.args !== void 0) {
        result.args = parseJsonObject(raw.args, "args", exports2.SOLIDIFIED_SCRIPT_LIMITS.maxArgsJsonBytes);
      }
      if (raw.timeoutSeconds !== void 0) {
        result.timeoutSeconds = parseTimeoutSeconds(raw.timeoutSeconds);
      }
      return result;
    }
  }
});

// ../shared/dist/storage-resources.js
var require_storage_resources = __commonJS({
  "../shared/dist/storage-resources.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.StorageResourceProtocolError = exports2.STORAGE_RESOURCE_LIMITS = exports2.STORAGE_RESOURCE_ERROR_CODES = exports2.STORAGE_SORT_ORDERS = exports2.STORAGE_RESOURCE_SORT_FIELDS = exports2.STORAGE_FILE_STATUSES = exports2.STORAGE_MEDIA_CATEGORIES = void 0;
    exports2.classifyStorageMimeCategory = classifyStorageMimeCategory;
    exports2.isStoragePreviewable = isStoragePreviewable;
    exports2.parseStorageNamespace = parseStorageNamespace;
    exports2.parseStorageTags = parseStorageTags;
    exports2.parseStorageFilename = parseStorageFilename;
    exports2.parseStorageResourceListQuery = parseStorageResourceListQuery;
    exports2.parseUpdateStorageResourceRequest = parseUpdateStorageResourceRequest;
    exports2.parseBatchUpdateStorageResourcesRequest = parseBatchUpdateStorageResourcesRequest;
    exports2.parsePurgeInactiveStorageSharesRequest = parsePurgeInactiveStorageSharesRequest;
    exports2.parseCleanupReleaseVersionsRequest = parseCleanupReleaseVersionsRequest;
    exports2.parseBatchRevokeStorageSharesRequest = parseBatchRevokeStorageSharesRequest;
    exports2.parseBatchDeleteStorageResourcesRequest = parseBatchDeleteStorageResourcesRequest;
    exports2.parseStorageGcPreviewOptions = parseStorageGcPreviewOptions;
    exports2.parseStorageGcRunRequest = parseStorageGcRunRequest;
    exports2.STORAGE_MEDIA_CATEGORIES = [
      "image",
      "video",
      "audio",
      "document",
      "archive",
      "other"
    ];
    exports2.STORAGE_FILE_STATUSES = [
      "pending",
      "completed",
      "failed"
    ];
    exports2.STORAGE_RESOURCE_SORT_FIELDS = [
      "createdAt",
      "size",
      "filename"
    ];
    exports2.STORAGE_SORT_ORDERS = ["asc", "desc"];
    exports2.STORAGE_RESOURCE_ERROR_CODES = {
      INVALID_INPUT: "STORAGE_RESOURCE_INVALID_INPUT",
      FILE_NOT_FOUND: "STORAGE_FILE_NOT_FOUND",
      FILE_PINNED: "STORAGE_FILE_PINNED",
      FILE_HAS_ACTIVE_SHARES: "FILE_HAS_ACTIVE_SHARES",
      STORAGE_PROVIDER_MISMATCH: "STORAGE_PROVIDER_MISMATCH",
      GC_DISK_SCAN_UNSUPPORTED: "STORAGE_GC_DISK_SCAN_UNSUPPORTED",
      UPLOAD_TOO_LARGE: "STORAGE_UPLOAD_TOO_LARGE"
    };
    exports2.STORAGE_RESOURCE_LIMITS = {
      namespacePattern: /^[a-z0-9][a-z0-9._-]{0,63}$/,
      maxFilenameLength: 255,
      maxTags: 16,
      maxTagLength: 32,
      maxNoteLength: 500,
      maxBatchDeleteIds: 100,
      maxMcpInlineBytes: 10 * 1024 * 1024,
      defaultStalePendingHours: 24,
      maxStalePendingHours: 24 * 30,
      defaultPageSize: 20,
      maxPageSize: 100
    };
    var StorageResourceProtocolError = class extends Error {
      code = exports2.STORAGE_RESOURCE_ERROR_CODES.INVALID_INPUT;
      constructor(message) {
        super(message);
        this.name = "StorageResourceProtocolError";
      }
    };
    exports2.StorageResourceProtocolError = StorageResourceProtocolError;
    var IMAGE_EXTS = /* @__PURE__ */ new Set([
      "png",
      "jpg",
      "jpeg",
      "webp",
      "gif",
      "svg",
      "avif",
      "bmp",
      "ico"
    ]);
    var VIDEO_EXTS = /* @__PURE__ */ new Set(["mp4", "webm", "mkv", "mov", "avi"]);
    var AUDIO_EXTS = /* @__PURE__ */ new Set(["mp3", "wav", "ogg", "flac", "aac", "m4a"]);
    var DOCUMENT_EXTS = /* @__PURE__ */ new Set([
      "pdf",
      "txt",
      "log",
      "md",
      "json",
      "csv",
      "xml",
      "yaml",
      "yml",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "ppt",
      "pptx"
    ]);
    var ARCHIVE_EXTS = /* @__PURE__ */ new Set([
      "zip",
      "tar",
      "gz",
      "tgz",
      "bz2",
      "xz",
      "7z",
      "rar"
    ]);
    var PREVIEWABLE_EXTS = /* @__PURE__ */ new Set([
      "png",
      "jpg",
      "jpeg",
      "webp",
      "gif",
      "svg",
      "avif",
      "bmp",
      "ico",
      "pdf",
      "mp4",
      "webm",
      "mp3",
      "wav",
      "ogg",
      "txt",
      "log",
      "md",
      "json",
      "csv",
      "xml"
    ]);
    function fileExtension(filename) {
      const idx = filename.lastIndexOf(".");
      if (idx <= 0 || idx === filename.length - 1)
        return "";
      return filename.slice(idx + 1).toLowerCase();
    }
    function classifyStorageMimeCategory(mimeType, filename) {
      const mime = (mimeType ?? "").toLowerCase();
      if (mime.startsWith("image/"))
        return "image";
      if (mime.startsWith("video/"))
        return "video";
      if (mime.startsWith("audio/"))
        return "audio";
      if (mime === "application/pdf" || mime.startsWith("text/") || mime === "application/json" || mime === "application/xml") {
        return "document";
      }
      if (mime === "application/zip" || mime === "application/x-tar" || mime === "application/gzip" || mime === "application/x-7z-compressed") {
        return "archive";
      }
      const ext = fileExtension(filename);
      if (IMAGE_EXTS.has(ext))
        return "image";
      if (VIDEO_EXTS.has(ext))
        return "video";
      if (AUDIO_EXTS.has(ext))
        return "audio";
      if (DOCUMENT_EXTS.has(ext))
        return "document";
      if (ARCHIVE_EXTS.has(ext))
        return "archive";
      return "other";
    }
    function isStoragePreviewable(filename) {
      return PREVIEWABLE_EXTS.has(fileExtension(filename));
    }
    function isPlainRecord(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function parseStorageNamespace(raw) {
      if (typeof raw !== "string") {
        throw new StorageResourceProtocolError("namespace must be a string");
      }
      const trimmed = raw.trim().toLowerCase();
      if (!exports2.STORAGE_RESOURCE_LIMITS.namespacePattern.test(trimmed)) {
        throw new StorageResourceProtocolError("namespace must match /^[a-z0-9][a-z0-9._-]{0,63}$/");
      }
      return trimmed;
    }
    function parseStorageTags(raw) {
      if (!Array.isArray(raw)) {
        throw new StorageResourceProtocolError("tags must be an array of strings");
      }
      const seen = /* @__PURE__ */ new Set();
      const result = [];
      for (const item of raw) {
        if (typeof item !== "string") {
          throw new StorageResourceProtocolError("each tag must be a string");
        }
        const trimmed = item.trim();
        if (!trimmed)
          continue;
        if (trimmed.length > exports2.STORAGE_RESOURCE_LIMITS.maxTagLength) {
          throw new StorageResourceProtocolError(`tag exceeds max length (${exports2.STORAGE_RESOURCE_LIMITS.maxTagLength})`);
        }
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          result.push(trimmed);
        }
      }
      if (result.length > exports2.STORAGE_RESOURCE_LIMITS.maxTags) {
        throw new StorageResourceProtocolError(`tags count exceeds max (${exports2.STORAGE_RESOURCE_LIMITS.maxTags})`);
      }
      return result;
    }
    function parseStorageFilename(raw) {
      if (typeof raw !== "string") {
        throw new StorageResourceProtocolError("filename must be a string");
      }
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > exports2.STORAGE_RESOURCE_LIMITS.maxFilenameLength) {
        throw new StorageResourceProtocolError(`filename must be 1..${exports2.STORAGE_RESOURCE_LIMITS.maxFilenameLength} characters`);
      }
      if (/[\\/\0\r\n]/.test(trimmed)) {
        throw new StorageResourceProtocolError("filename cannot contain path separators or control characters");
      }
      return trimmed;
    }
    function parseOptionalBooleanQuery(value, field) {
      if (value === void 0 || value === "")
        return void 0;
      if (typeof value === "boolean")
        return value;
      if (value === "true")
        return true;
      if (value === "false")
        return false;
      throw new StorageResourceProtocolError(`${field} must be a boolean`);
    }
    function parsePositiveInt(value, fallback, min, max, field) {
      if (value === void 0 || value === "")
        return fallback;
      const parsed = typeof value === "number" ? value : Number(value);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new StorageResourceProtocolError(`${field} must be an integer between ${min} and ${max}`);
      }
      return parsed;
    }
    function parseStorageResourceListQuery(raw) {
      const allowed = /* @__PURE__ */ new Set([
        "q",
        "namespace",
        "purpose",
        "tag",
        "category",
        "status",
        "pinned",
        "expired",
        "sortBy",
        "sortOrder",
        "page",
        "pageSize"
      ]);
      for (const key of Object.keys(raw)) {
        if (!allowed.has(key)) {
          throw new StorageResourceProtocolError(`Unknown query parameter: ${key}`);
        }
      }
      const q = typeof raw.q === "string" && raw.q.trim() ? raw.q.trim() : void 0;
      const namespace = typeof raw.namespace === "string" && raw.namespace.trim() ? parseStorageNamespace(raw.namespace) : void 0;
      const purpose = typeof raw.purpose === "string" && raw.purpose.trim() ? raw.purpose.trim() : void 0;
      const tag = typeof raw.tag === "string" && raw.tag.trim() ? raw.tag.trim() : void 0;
      let category;
      if (raw.category !== void 0 && raw.category !== "") {
        if (typeof raw.category !== "string" || !exports2.STORAGE_MEDIA_CATEGORIES.includes(raw.category)) {
          throw new StorageResourceProtocolError("Invalid category");
        }
        category = raw.category;
      }
      let status;
      if (raw.status !== void 0 && raw.status !== "") {
        if (typeof raw.status !== "string" || !exports2.STORAGE_FILE_STATUSES.includes(raw.status)) {
          throw new StorageResourceProtocolError("Invalid status");
        }
        status = raw.status;
      }
      let sortBy = "createdAt";
      if (raw.sortBy !== void 0 && raw.sortBy !== "") {
        if (typeof raw.sortBy !== "string" || !exports2.STORAGE_RESOURCE_SORT_FIELDS.includes(raw.sortBy)) {
          throw new StorageResourceProtocolError("Invalid sortBy");
        }
        sortBy = raw.sortBy;
      }
      let sortOrder = "desc";
      if (raw.sortOrder !== void 0 && raw.sortOrder !== "") {
        if (typeof raw.sortOrder !== "string" || !exports2.STORAGE_SORT_ORDERS.includes(raw.sortOrder)) {
          throw new StorageResourceProtocolError("Invalid sortOrder");
        }
        sortOrder = raw.sortOrder;
      }
      return {
        ...q ? { q } : {},
        ...namespace ? { namespace } : {},
        ...purpose ? { purpose } : {},
        ...tag ? { tag } : {},
        ...category ? { category } : {},
        ...status ? { status } : {},
        ...raw.pinned !== void 0 && raw.pinned !== "" ? { pinned: parseOptionalBooleanQuery(raw.pinned, "pinned") } : {},
        ...raw.expired !== void 0 && raw.expired !== "" ? { expired: parseOptionalBooleanQuery(raw.expired, "expired") } : {},
        sortBy,
        sortOrder,
        page: parsePositiveInt(raw.page, 1, 1, 1e5, "page"),
        pageSize: parsePositiveInt(raw.pageSize, exports2.STORAGE_RESOURCE_LIMITS.defaultPageSize, 1, exports2.STORAGE_RESOURCE_LIMITS.maxPageSize, "pageSize")
      };
    }
    function parseUpdateStorageResourceRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      const allowed = /* @__PURE__ */ new Set([
        "filename",
        "namespace",
        "tags",
        "note",
        "pinned",
        "expiresAt"
      ]);
      for (const key of Object.keys(raw)) {
        if (!allowed.has(key)) {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      const result = {};
      if (raw.filename !== void 0) {
        result.filename = parseStorageFilename(raw.filename);
      }
      if (raw.namespace !== void 0) {
        result.namespace = parseStorageNamespace(raw.namespace);
      }
      if (raw.tags !== void 0) {
        result.tags = parseStorageTags(raw.tags);
      }
      if (raw.note !== void 0) {
        if (raw.note === null) {
          result.note = null;
        } else if (typeof raw.note === "string") {
          const trimmed = raw.note.trim();
          if (trimmed.length > exports2.STORAGE_RESOURCE_LIMITS.maxNoteLength) {
            throw new StorageResourceProtocolError(`note exceeds max length (${exports2.STORAGE_RESOURCE_LIMITS.maxNoteLength})`);
          }
          result.note = trimmed ? trimmed : null;
        } else {
          throw new StorageResourceProtocolError("note must be a string or null");
        }
      }
      if (raw.pinned !== void 0) {
        if (typeof raw.pinned !== "boolean") {
          throw new StorageResourceProtocolError("pinned must be a boolean");
        }
        result.pinned = raw.pinned;
      }
      if (raw.expiresAt !== void 0) {
        if (raw.expiresAt === null) {
          result.expiresAt = null;
        } else if (typeof raw.expiresAt === "string") {
          const parsed = Date.parse(raw.expiresAt);
          if (!Number.isFinite(parsed)) {
            throw new StorageResourceProtocolError("expiresAt must be an ISO date");
          }
          result.expiresAt = new Date(parsed).toISOString();
        } else {
          throw new StorageResourceProtocolError("expiresAt must be an ISO string or null");
        }
      }
      if (Object.keys(result).length === 0) {
        throw new StorageResourceProtocolError("At least one field is required");
      }
      return result;
    }
    function parseBatchIds(rawIds) {
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        throw new StorageResourceProtocolError("ids must be a non-empty array");
      }
      const ids = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of rawIds) {
        if (typeof item !== "string" || !item.trim()) {
          throw new StorageResourceProtocolError("each id must be a non-empty string");
        }
        const trimmed = item.trim();
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          ids.push(trimmed);
        }
      }
      if (ids.length > exports2.STORAGE_RESOURCE_LIMITS.maxBatchDeleteIds) {
        throw new StorageResourceProtocolError(`ids exceeds max (${exports2.STORAGE_RESOURCE_LIMITS.maxBatchDeleteIds})`);
      }
      return ids;
    }
    function parseBatchUpdateStorageResourcesRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      const allowed = /* @__PURE__ */ new Set([
        "ids",
        "namespace",
        "tags",
        "note",
        "pinned",
        "expiresAt"
      ]);
      for (const key of Object.keys(raw)) {
        if (!allowed.has(key)) {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      const ids = parseBatchIds(raw.ids);
      const patchRaw = {};
      for (const field of ["namespace", "tags", "note", "pinned", "expiresAt"]) {
        if (raw[field] !== void 0)
          patchRaw[field] = raw[field];
      }
      const patch = parseUpdateStorageResourceRequest(patchRaw);
      return { ids, ...patch };
    }
    function parsePurgeInactiveStorageSharesRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      for (const key of Object.keys(raw)) {
        if (key !== "ids" && key !== "statuses") {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      let ids;
      if (raw.ids !== void 0) {
        ids = parseBatchIds(raw.ids);
      }
      let statuses;
      if (raw.statuses !== void 0) {
        if (!Array.isArray(raw.statuses) || raw.statuses.length === 0) {
          throw new StorageResourceProtocolError("statuses must be a non-empty array");
        }
        const seen = /* @__PURE__ */ new Set();
        for (const s of raw.statuses) {
          if (s !== "revoked" && s !== "invalid") {
            throw new StorageResourceProtocolError("statuses items must be revoked or invalid");
          }
          seen.add(s);
        }
        statuses = Array.from(seen);
      }
      if (!ids && !statuses) {
        throw new StorageResourceProtocolError("ids or statuses must be provided");
      }
      return {
        ...ids ? { ids } : {},
        ...statuses ? { statuses } : {}
      };
    }
    function parseCleanupReleaseVersionsRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      for (const key of Object.keys(raw)) {
        if (key !== "versions") {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      if (!Array.isArray(raw.versions) || raw.versions.length === 0) {
        throw new StorageResourceProtocolError("versions must be a non-empty array");
      }
      const seen = /* @__PURE__ */ new Set();
      const versions = [];
      for (const v of raw.versions) {
        if (typeof v !== "string" || !/^\d+\.\d+\.\d+$/.test(v.trim())) {
          throw new StorageResourceProtocolError("each version must be in x.y.z format");
        }
        const trimmed = v.trim();
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          versions.push(trimmed);
        }
      }
      if (versions.length > 50) {
        throw new StorageResourceProtocolError("versions exceeds max (50)");
      }
      return { versions };
    }
    function parseBatchRevokeStorageSharesRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      for (const key of Object.keys(raw)) {
        if (key !== "ids") {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      return { ids: parseBatchIds(raw.ids) };
    }
    function parseBatchDeleteStorageResourcesRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      for (const key of Object.keys(raw)) {
        if (key !== "ids" && key !== "force") {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      const ids = parseBatchIds(raw.ids);
      if (raw.force !== void 0 && typeof raw.force !== "boolean") {
        throw new StorageResourceProtocolError("force must be a boolean");
      }
      return {
        ids,
        ...raw.force !== void 0 ? { force: raw.force } : {}
      };
    }
    function parseStorageGcPreviewOptions(raw) {
      for (const key of Object.keys(raw)) {
        if (key !== "stalePendingHours" && key !== "includeLocalScan") {
          throw new StorageResourceProtocolError(`Unknown query parameter: ${key}`);
        }
      }
      const stalePendingHours = parsePositiveInt(raw.stalePendingHours, exports2.STORAGE_RESOURCE_LIMITS.defaultStalePendingHours, 1, exports2.STORAGE_RESOURCE_LIMITS.maxStalePendingHours, "stalePendingHours");
      const includeLocalScan = parseOptionalBooleanQuery(raw.includeLocalScan, "includeLocalScan") ?? true;
      return { stalePendingHours, includeLocalScan };
    }
    function parseStorageGcRunRequest(raw) {
      if (!isPlainRecord(raw)) {
        throw new StorageResourceProtocolError("Request body must be an object");
      }
      const allowed = /* @__PURE__ */ new Set([
        "cleanExpired",
        "cleanStalePending",
        "cleanDbGhosts",
        "cleanDiskOrphans",
        "stalePendingHours",
        "orphanKeys"
      ]);
      for (const key of Object.keys(raw)) {
        if (!allowed.has(key)) {
          throw new StorageResourceProtocolError(`Unknown field: ${key}`);
        }
      }
      const boolField = (k) => {
        const v = raw[k];
        if (v === void 0)
          return void 0;
        if (typeof v !== "boolean") {
          throw new StorageResourceProtocolError(`${k} must be a boolean`);
        }
        return v;
      };
      let orphanKeys;
      if (raw.orphanKeys !== void 0) {
        if (!Array.isArray(raw.orphanKeys)) {
          throw new StorageResourceProtocolError("orphanKeys must be an array");
        }
        orphanKeys = raw.orphanKeys.map((item) => {
          if (typeof item !== "string" || !item.trim()) {
            throw new StorageResourceProtocolError("each orphanKey must be a non-empty string");
          }
          return item.trim();
        });
      }
      return {
        ...boolField("cleanExpired") !== void 0 ? { cleanExpired: boolField("cleanExpired") } : {},
        ...boolField("cleanStalePending") !== void 0 ? { cleanStalePending: boolField("cleanStalePending") } : {},
        ...boolField("cleanDbGhosts") !== void 0 ? { cleanDbGhosts: boolField("cleanDbGhosts") } : {},
        ...boolField("cleanDiskOrphans") !== void 0 ? { cleanDiskOrphans: boolField("cleanDiskOrphans") } : {},
        ...raw.stalePendingHours !== void 0 ? {
          stalePendingHours: parsePositiveInt(raw.stalePendingHours, exports2.STORAGE_RESOURCE_LIMITS.defaultStalePendingHours, 1, exports2.STORAGE_RESOURCE_LIMITS.maxStalePendingHours, "stalePendingHours")
        } : {},
        ...orphanKeys !== void 0 ? { orphanKeys } : {}
      };
    }
  }
});

// ../shared/dist/index.js
var require_dist = __commonJS({
  "../shared/dist/index.js"(exports2) {
    "use strict";
    var __createBinding = exports2 && exports2.__createBinding || (Object.create ? function(o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      var desc = Object.getOwnPropertyDescriptor(m, k);
      if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
        desc = { enumerable: true, get: function() {
          return m[k];
        } };
      }
      Object.defineProperty(o, k2, desc);
    } : function(o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      o[k2] = m[k];
    });
    var __exportStar = exports2 && exports2.__exportStar || function(m, exports3) {
      for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports3, p)) __createBinding(exports3, m, p);
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.ReleaseClientState = exports2.parseJobLogLine = exports2.JobLogProtocolError = exports2.JOB_LOG_SERVER_EVENTS = exports2.JOB_LOG_LIMITS = exports2.JOB_LOG_LEVELS = exports2.JOB_LOG_CLIENT_EVENTS = exports2.parseTailnetStatus = exports2.parseTailnetSnapshot = exports2.parseTailnetSecretResponse = exports2.parseTailnetSecretRequest = exports2.parseTailnetKeyInput = exports2.parseTailnetKeyInfo = exports2.parseTailnetJobResult = exports2.parseTailnetJobPayload = exports2.parseTailnetCapability = exports2.isTailnetErrorCode = exports2.assertTailnetSecretUsable = exports2.TAILNET_PROTOCOL_VERSION = exports2.TAILNET_ERROR_CODES = exports2.TAILNET_CAPABILITY = exports2.parseGitSshTargetInput = exports2.parseGitSshCommand = exports2.parseGitSshCapability = exports2.parseGitSshAck = exports2.isGitSshTargetState = exports2.isGitSshFailureCode = exports2.GitSshProtocolError = exports2.GIT_SSH_TARGET_STATES = exports2.GIT_SSH_PROTOCOL_VERSION = exports2.GIT_SSH_MAX_TARGETS = exports2.GIT_SSH_FAILURE_CODES = exports2.parseClientInstallerPlatform = exports2.parseClientInstallerNameUpdate = exports2.parseClientInstallerConfigUpdate = exports2.ClientInstallerErrorCode = exports2.parseClientAnnotationsInput = exports2.parseClientAnnotations = exports2.hasClientAnnotations = exports2.parseClientRetireInput = exports2.parseClientPruneInput = exports2.parseClientListStatus = exports2.ClientLifecycleProtocolError = exports2.CLIENT_PURGE_BLOCKER_TABLES = exports2.CLIENT_PRUNE_OFFLINE_DAYS_MIN = exports2.CLIENT_PRUNE_OFFLINE_DAYS_MAX = exports2.CLIENT_LIST_STATUSES = exports2.CLIENT_LIFECYCLE_ERROR_CODES = exports2.describeTransportError = exports2.VERSION = void 0;
    exports2.FrpProtocolError = exports2.FRP_ERROR_CODES = exports2.FRP_MAPPING_STATUSES = exports2.StorageProviderKind = exports2.AuthTokenErrorCode = exports2.AuthErrorCode = exports2.FileErrorCode = exports2.parseFileJobPayload = exports2.FILE_TEXT_MAX_BYTES = exports2.FILE_RANGE_MAX_BYTES = exports2.FILE_PREVIEW_MAX_BYTES = exports2.FILE_PATH_MAX_LENGTH = exports2.parsePrivilegedCapabilityStatus = exports2.parseMachineRegister = exports2.parseMachineFingerprint = exports2.parseMachineInstallation = exports2.parseRemoteDevCapabilityStatus = exports2.parseAcpCapabilityStatus = exports2.getClientInstallationCompliance = exports2.PrivilegedCapabilityMode = exports2.MachineInstallationMode = exports2.ClientInstallationComplianceReason = exports2.JobStatus = exports2.JobType = exports2.Events = exports2.parseReleaseBaselineWriteInput = exports2.parseReleaseSignManifestInput = exports2.parseReleaseSignableManifest = exports2.parseMuslPtyBuildMeta = exports2.parseReleaseBaselineVariant = exports2.parseReleaseDeltaManifest = exports2.parseReleaseFileEntry = exports2.canonicalReleaseManifestJson = exports2.isSafeReleaseFilePath = exports2.ReleaseArtifactErrorCode = exports2.CONTROL_PROTOCOL_VERSION = exports2.isReleaseArchiveAvailable = exports2.platformFromOs = exports2.parseReleaseUploadPartRefresh = exports2.parseReleaseUploadCreateInput = exports2.parseReleaseUploadComplete = exports2.parseReleaseNotes = exports2.RELEASE_NOTES_MAX_LENGTH = exports2.RELEASE_BASELINE_VARIANTS = exports2.RELEASE_BASELINE_LIMIT_MAX = exports2.MUSL_PTY_MAX_BYTES = exports2.RELEASE_SIGNING_FILES_MAX = exports2.ReleaseSigningErrorCode = exports2.ReleaseUploadErrorCode = exports2.ReleaseStatus = void 0;
    exports2.parseFeatureVerificationReport = exports2.parseFeatureUpdateInput = exports2.parseFeatureInvocation = exports2.parseFeatureInputs = exports2.parseFeatureCreateInput = exports2.parseFeatureContract = exports2.getFeatureFreshness = exports2.FeatureProtocolError = exports2.FEATURE_VERIFICATION_SOURCES = exports2.FEATURE_STATUSES = exports2.FEATURE_STALE_AFTER_DAYS = exports2.FEATURE_SCOPES = exports2.FEATURE_ERROR_CODES = exports2.parseFrpRuntimeStateReport = exports2.parseFrpRuntimeStateAck = exports2.parseFrpReconcileResult = exports2.parseFrpReconcilePayload = exports2.parseFrpCapabilityStatus = exports2.FRP_RECONCILE_PROTOCOL_VERSION = exports2.StorageShareErrorCode = exports2.FrpJobType = void 0;
    exports2.parseFrpOperationTimeout = parseFrpOperationTimeout;
    exports2.parseFrpMappingCreateRequest = parseFrpMappingCreateRequest;
    var version_js_1 = require_version();
    Object.defineProperty(exports2, "VERSION", { enumerable: true, get: function() {
      return version_js_1.VERSION;
    } });
    var network_js_1 = require_network();
    Object.defineProperty(exports2, "describeTransportError", { enumerable: true, get: function() {
      return network_js_1.describeTransportError;
    } });
    var client_lifecycle_js_1 = require_client_lifecycle();
    Object.defineProperty(exports2, "CLIENT_LIFECYCLE_ERROR_CODES", { enumerable: true, get: function() {
      return client_lifecycle_js_1.CLIENT_LIFECYCLE_ERROR_CODES;
    } });
    Object.defineProperty(exports2, "CLIENT_LIST_STATUSES", { enumerable: true, get: function() {
      return client_lifecycle_js_1.CLIENT_LIST_STATUSES;
    } });
    Object.defineProperty(exports2, "CLIENT_PRUNE_OFFLINE_DAYS_MAX", { enumerable: true, get: function() {
      return client_lifecycle_js_1.CLIENT_PRUNE_OFFLINE_DAYS_MAX;
    } });
    Object.defineProperty(exports2, "CLIENT_PRUNE_OFFLINE_DAYS_MIN", { enumerable: true, get: function() {
      return client_lifecycle_js_1.CLIENT_PRUNE_OFFLINE_DAYS_MIN;
    } });
    Object.defineProperty(exports2, "CLIENT_PURGE_BLOCKER_TABLES", { enumerable: true, get: function() {
      return client_lifecycle_js_1.CLIENT_PURGE_BLOCKER_TABLES;
    } });
    Object.defineProperty(exports2, "ClientLifecycleProtocolError", { enumerable: true, get: function() {
      return client_lifecycle_js_1.ClientLifecycleProtocolError;
    } });
    Object.defineProperty(exports2, "parseClientListStatus", { enumerable: true, get: function() {
      return client_lifecycle_js_1.parseClientListStatus;
    } });
    Object.defineProperty(exports2, "parseClientPruneInput", { enumerable: true, get: function() {
      return client_lifecycle_js_1.parseClientPruneInput;
    } });
    Object.defineProperty(exports2, "parseClientRetireInput", { enumerable: true, get: function() {
      return client_lifecycle_js_1.parseClientRetireInput;
    } });
    var client_annotations_js_1 = require_client_annotations();
    Object.defineProperty(exports2, "hasClientAnnotations", { enumerable: true, get: function() {
      return client_annotations_js_1.hasClientAnnotations;
    } });
    Object.defineProperty(exports2, "parseClientAnnotations", { enumerable: true, get: function() {
      return client_annotations_js_1.parseClientAnnotations;
    } });
    Object.defineProperty(exports2, "parseClientAnnotationsInput", { enumerable: true, get: function() {
      return client_annotations_js_1.parseClientAnnotationsInput;
    } });
    var client_installer_js_1 = require_client_installer();
    Object.defineProperty(exports2, "ClientInstallerErrorCode", { enumerable: true, get: function() {
      return client_installer_js_1.ClientInstallerErrorCode;
    } });
    Object.defineProperty(exports2, "parseClientInstallerConfigUpdate", { enumerable: true, get: function() {
      return client_installer_js_1.parseClientInstallerConfigUpdate;
    } });
    Object.defineProperty(exports2, "parseClientInstallerNameUpdate", { enumerable: true, get: function() {
      return client_installer_js_1.parseClientInstallerNameUpdate;
    } });
    Object.defineProperty(exports2, "parseClientInstallerPlatform", { enumerable: true, get: function() {
      return client_installer_js_1.parseClientInstallerPlatform;
    } });
    __exportStar(require_update(), exports2);
    __exportStar(require_release_target(), exports2);
    __exportStar(require_studio_config(), exports2);
    var git_ssh_js_1 = require_git_ssh();
    Object.defineProperty(exports2, "GIT_SSH_FAILURE_CODES", { enumerable: true, get: function() {
      return git_ssh_js_1.GIT_SSH_FAILURE_CODES;
    } });
    Object.defineProperty(exports2, "GIT_SSH_MAX_TARGETS", { enumerable: true, get: function() {
      return git_ssh_js_1.GIT_SSH_MAX_TARGETS;
    } });
    Object.defineProperty(exports2, "GIT_SSH_PROTOCOL_VERSION", { enumerable: true, get: function() {
      return git_ssh_js_1.GIT_SSH_PROTOCOL_VERSION;
    } });
    Object.defineProperty(exports2, "GIT_SSH_TARGET_STATES", { enumerable: true, get: function() {
      return git_ssh_js_1.GIT_SSH_TARGET_STATES;
    } });
    Object.defineProperty(exports2, "GitSshProtocolError", { enumerable: true, get: function() {
      return git_ssh_js_1.GitSshProtocolError;
    } });
    Object.defineProperty(exports2, "isGitSshFailureCode", { enumerable: true, get: function() {
      return git_ssh_js_1.isGitSshFailureCode;
    } });
    Object.defineProperty(exports2, "isGitSshTargetState", { enumerable: true, get: function() {
      return git_ssh_js_1.isGitSshTargetState;
    } });
    Object.defineProperty(exports2, "parseGitSshAck", { enumerable: true, get: function() {
      return git_ssh_js_1.parseGitSshAck;
    } });
    Object.defineProperty(exports2, "parseGitSshCapability", { enumerable: true, get: function() {
      return git_ssh_js_1.parseGitSshCapability;
    } });
    Object.defineProperty(exports2, "parseGitSshCommand", { enumerable: true, get: function() {
      return git_ssh_js_1.parseGitSshCommand;
    } });
    Object.defineProperty(exports2, "parseGitSshTargetInput", { enumerable: true, get: function() {
      return git_ssh_js_1.parseGitSshTargetInput;
    } });
    var tailnet_js_1 = require_tailnet();
    Object.defineProperty(exports2, "TAILNET_CAPABILITY", { enumerable: true, get: function() {
      return tailnet_js_1.TAILNET_CAPABILITY;
    } });
    Object.defineProperty(exports2, "TAILNET_ERROR_CODES", { enumerable: true, get: function() {
      return tailnet_js_1.TAILNET_ERROR_CODES;
    } });
    Object.defineProperty(exports2, "TAILNET_PROTOCOL_VERSION", { enumerable: true, get: function() {
      return tailnet_js_1.TAILNET_PROTOCOL_VERSION;
    } });
    Object.defineProperty(exports2, "assertTailnetSecretUsable", { enumerable: true, get: function() {
      return tailnet_js_1.assertTailnetSecretUsable;
    } });
    Object.defineProperty(exports2, "isTailnetErrorCode", { enumerable: true, get: function() {
      return tailnet_js_1.isTailnetErrorCode;
    } });
    Object.defineProperty(exports2, "parseTailnetCapability", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetCapability;
    } });
    Object.defineProperty(exports2, "parseTailnetJobPayload", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetJobPayload;
    } });
    Object.defineProperty(exports2, "parseTailnetJobResult", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetJobResult;
    } });
    Object.defineProperty(exports2, "parseTailnetKeyInfo", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetKeyInfo;
    } });
    Object.defineProperty(exports2, "parseTailnetKeyInput", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetKeyInput;
    } });
    Object.defineProperty(exports2, "parseTailnetSecretRequest", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetSecretRequest;
    } });
    Object.defineProperty(exports2, "parseTailnetSecretResponse", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetSecretResponse;
    } });
    Object.defineProperty(exports2, "parseTailnetSnapshot", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetSnapshot;
    } });
    Object.defineProperty(exports2, "parseTailnetStatus", { enumerable: true, get: function() {
      return tailnet_js_1.parseTailnetStatus;
    } });
    __exportStar(require_terminal(), exports2);
    var job_log_js_1 = require_job_log();
    Object.defineProperty(exports2, "JOB_LOG_CLIENT_EVENTS", { enumerable: true, get: function() {
      return job_log_js_1.JOB_LOG_CLIENT_EVENTS;
    } });
    Object.defineProperty(exports2, "JOB_LOG_LEVELS", { enumerable: true, get: function() {
      return job_log_js_1.JOB_LOG_LEVELS;
    } });
    Object.defineProperty(exports2, "JOB_LOG_LIMITS", { enumerable: true, get: function() {
      return job_log_js_1.JOB_LOG_LIMITS;
    } });
    Object.defineProperty(exports2, "JOB_LOG_SERVER_EVENTS", { enumerable: true, get: function() {
      return job_log_js_1.JOB_LOG_SERVER_EVENTS;
    } });
    Object.defineProperty(exports2, "JobLogProtocolError", { enumerable: true, get: function() {
      return job_log_js_1.JobLogProtocolError;
    } });
    Object.defineProperty(exports2, "parseJobLogLine", { enumerable: true, get: function() {
      return job_log_js_1.parseJobLogLine;
    } });
    var update_js_1 = require_update();
    Object.defineProperty(exports2, "ReleaseClientState", { enumerable: true, get: function() {
      return update_js_1.ReleaseClientState;
    } });
    Object.defineProperty(exports2, "ReleaseStatus", { enumerable: true, get: function() {
      return update_js_1.ReleaseStatus;
    } });
    Object.defineProperty(exports2, "ReleaseUploadErrorCode", { enumerable: true, get: function() {
      return update_js_1.ReleaseUploadErrorCode;
    } });
    Object.defineProperty(exports2, "ReleaseSigningErrorCode", { enumerable: true, get: function() {
      return update_js_1.ReleaseSigningErrorCode;
    } });
    Object.defineProperty(exports2, "RELEASE_SIGNING_FILES_MAX", { enumerable: true, get: function() {
      return update_js_1.RELEASE_SIGNING_FILES_MAX;
    } });
    Object.defineProperty(exports2, "MUSL_PTY_MAX_BYTES", { enumerable: true, get: function() {
      return update_js_1.MUSL_PTY_MAX_BYTES;
    } });
    Object.defineProperty(exports2, "RELEASE_BASELINE_LIMIT_MAX", { enumerable: true, get: function() {
      return update_js_1.RELEASE_BASELINE_LIMIT_MAX;
    } });
    Object.defineProperty(exports2, "RELEASE_BASELINE_VARIANTS", { enumerable: true, get: function() {
      return update_js_1.RELEASE_BASELINE_VARIANTS;
    } });
    Object.defineProperty(exports2, "RELEASE_NOTES_MAX_LENGTH", { enumerable: true, get: function() {
      return update_js_1.RELEASE_NOTES_MAX_LENGTH;
    } });
    Object.defineProperty(exports2, "parseReleaseNotes", { enumerable: true, get: function() {
      return update_js_1.parseReleaseNotes;
    } });
    Object.defineProperty(exports2, "parseReleaseUploadComplete", { enumerable: true, get: function() {
      return update_js_1.parseReleaseUploadComplete;
    } });
    Object.defineProperty(exports2, "parseReleaseUploadCreateInput", { enumerable: true, get: function() {
      return update_js_1.parseReleaseUploadCreateInput;
    } });
    Object.defineProperty(exports2, "parseReleaseUploadPartRefresh", { enumerable: true, get: function() {
      return update_js_1.parseReleaseUploadPartRefresh;
    } });
    Object.defineProperty(exports2, "platformFromOs", { enumerable: true, get: function() {
      return update_js_1.platformFromOs;
    } });
    Object.defineProperty(exports2, "isReleaseArchiveAvailable", { enumerable: true, get: function() {
      return update_js_1.isReleaseArchiveAvailable;
    } });
    Object.defineProperty(exports2, "CONTROL_PROTOCOL_VERSION", { enumerable: true, get: function() {
      return update_js_1.CONTROL_PROTOCOL_VERSION;
    } });
    Object.defineProperty(exports2, "ReleaseArtifactErrorCode", { enumerable: true, get: function() {
      return update_js_1.ReleaseArtifactErrorCode;
    } });
    Object.defineProperty(exports2, "isSafeReleaseFilePath", { enumerable: true, get: function() {
      return update_js_1.isSafeReleaseFilePath;
    } });
    Object.defineProperty(exports2, "canonicalReleaseManifestJson", { enumerable: true, get: function() {
      return update_js_1.canonicalReleaseManifestJson;
    } });
    Object.defineProperty(exports2, "parseReleaseFileEntry", { enumerable: true, get: function() {
      return update_js_1.parseReleaseFileEntry;
    } });
    Object.defineProperty(exports2, "parseReleaseDeltaManifest", { enumerable: true, get: function() {
      return update_js_1.parseReleaseDeltaManifest;
    } });
    Object.defineProperty(exports2, "parseReleaseBaselineVariant", { enumerable: true, get: function() {
      return update_js_1.parseReleaseBaselineVariant;
    } });
    Object.defineProperty(exports2, "parseMuslPtyBuildMeta", { enumerable: true, get: function() {
      return update_js_1.parseMuslPtyBuildMeta;
    } });
    Object.defineProperty(exports2, "parseReleaseSignableManifest", { enumerable: true, get: function() {
      return update_js_1.parseReleaseSignableManifest;
    } });
    Object.defineProperty(exports2, "parseReleaseSignManifestInput", { enumerable: true, get: function() {
      return update_js_1.parseReleaseSignManifestInput;
    } });
    Object.defineProperty(exports2, "parseReleaseBaselineWriteInput", { enumerable: true, get: function() {
      return update_js_1.parseReleaseBaselineWriteInput;
    } });
    exports2.Events = {
      REGISTER: "register",
      HEARTBEAT: "heartbeat",
      JOB_DISPATCH: "job:dispatch",
      JOB_STDOUT: "job:stdout",
      JOB_STDERR: "job:stderr",
      JOB_DONE: "job:done",
      JOB_PROGRESS: "job:progress",
      JOB_CANCEL: "job:cancel",
      JOB_CANCELLED: "job:cancelled",
      JOB_CANCEL_FAILED: "job:cancel-failed",
      JOB_UPDATE: "job:update",
      /** Client → Server：Job 生命周期相位（ADR-0054），只承载相位不承载输出正文。 */
      JOB_LOG: "job:log",
      STATUS_REPORT: "status:report",
      TERMINAL_REQUEST: "terminal:request",
      TERMINAL_RESPONSE: "terminal:response",
      TERMINAL_OUTPUT: "terminal:output",
      TERMINAL_EXIT: "terminal:exit",
      TERMINAL_STATE: "terminal:state",
      TERMINAL_ATTACH: "terminal:attach",
      TERMINAL_DETACH: "terminal:detach",
      TERMINAL_INPUT: "terminal:input",
      TERMINAL_RESIZE: "terminal:resize",
      TERMINAL_TAKEOVER: "terminal:takeover",
      TERMINAL_ACK_OUTPUT: "terminal:ack-output",
      TERMINAL_RESYNC: "terminal:resync",
      TERMINAL_ATTACHED: "terminal:attached",
      TERMINAL_SNAPSHOT: "terminal:snapshot",
      TERMINAL_CONTROL: "terminal:control",
      TERMINAL_SESSION_STATE: "terminal:session-state",
      TERMINAL_RESYNC_REQUIRED: "terminal:resync-required",
      TERMINAL_ERROR: "terminal:error",
      UPDATE_REQUEST: "update:request",
      UPDATE_READY: "update:ready",
      UPDATE_FAILED: "update:failed",
      SERVER_SHUTDOWN: "server:shutdown",
      FRP_STATE: "frp:state",
      FRP_STATE_ACK: "frp:state-ack",
      GIT_SSH_COMMAND: "git-ssh:command",
      GIT_SSH_ACK: "git-ssh:ack",
      TASK_COMMAND: "task:command",
      TASK_COMMAND_RESULT: "task:command-result",
      TASK_EVENT: "task:event",
      /** Server ⇄ Client：Tailnet 凭据短时交付（ADR-0062），正文仅目标 socket 接收 */
      TAILNET_SECRET_REQUEST: "tailnet:secret-request",
      TAILNET_SECRET_RESPONSE: "tailnet:secret-response",
      /** Server ⇄ Client：分布式 ProjectForge 专线（ADR-0076） */
      PF_REQUEST: "pf:request",
      PF_RESPONSE: "pf:response",
      PF_PROJECTS_SYNC: "pf:projects-sync",
      /** Server → Client：全集群本机 ProjectForge 认证 Token 同步（ADR-0085） */
      PF_LOCAL_AUTH_SYNC: "pf:local-auth-sync",
      /** Server → /app 浏览器：领域事件总线实时推送（ADR-0080） */
      EVENTBUS_EVENT: "eventbus:event"
    };
    var JobType;
    (function(JobType2) {
      JobType2["EXEC"] = "exec";
      JobType2["FILE_LIST"] = "file.list";
      JobType2["FILE_STAT"] = "file.stat";
      JobType2["FILE_READ_TEXT"] = "file.readText";
      JobType2["FILE_READ_RANGE"] = "file.readRange";
      JobType2["FILE_WRITE_TEXT"] = "file.writeText";
      JobType2["FILE_MKDIR"] = "file.mkdir";
      JobType2["FILE_DELETE"] = "file.delete";
      JobType2["FILE_MOVE"] = "file.move";
      JobType2["FILE_EXPORT"] = "file.export";
      JobType2["FILE_IMPORT"] = "file.import";
      JobType2["FRP_CREATE"] = "frp.create";
      JobType2["FRP_DELETE"] = "frp.delete";
      JobType2["FRP_LIST"] = "frp.list";
      JobType2["FRP_RECONCILE"] = "frp.reconcile";
      JobType2["FILE_ROOTS"] = "file.roots";
      JobType2["TAILNET_MANAGE"] = "tailnet.manage";
    })(JobType || (exports2.JobType = JobType = {}));
    var JobStatus2;
    (function(JobStatus3) {
      JobStatus3["IDLE"] = "idle";
      JobStatus3["PENDING"] = "pending";
      JobStatus3["RUNNING"] = "running";
      JobStatus3["WAITING_INPUT"] = "waiting_input";
      JobStatus3["DONE"] = "done";
      JobStatus3["ERROR"] = "error";
      JobStatus3["DISCONNECTED"] = "disconnected";
      JobStatus3["CANCELLED"] = "cancelled";
    })(JobStatus2 || (exports2.JobStatus = JobStatus2 = {}));
    var machine_register_js_1 = require_machine_register();
    Object.defineProperty(exports2, "ClientInstallationComplianceReason", { enumerable: true, get: function() {
      return machine_register_js_1.ClientInstallationComplianceReason;
    } });
    Object.defineProperty(exports2, "MachineInstallationMode", { enumerable: true, get: function() {
      return machine_register_js_1.MachineInstallationMode;
    } });
    Object.defineProperty(exports2, "PrivilegedCapabilityMode", { enumerable: true, get: function() {
      return machine_register_js_1.PrivilegedCapabilityMode;
    } });
    Object.defineProperty(exports2, "getClientInstallationCompliance", { enumerable: true, get: function() {
      return machine_register_js_1.getClientInstallationCompliance;
    } });
    Object.defineProperty(exports2, "parseAcpCapabilityStatus", { enumerable: true, get: function() {
      return machine_register_js_1.parseAcpCapabilityStatus;
    } });
    Object.defineProperty(exports2, "parseRemoteDevCapabilityStatus", { enumerable: true, get: function() {
      return machine_register_js_1.parseRemoteDevCapabilityStatus;
    } });
    Object.defineProperty(exports2, "parseMachineInstallation", { enumerable: true, get: function() {
      return machine_register_js_1.parseMachineInstallation;
    } });
    Object.defineProperty(exports2, "parseMachineFingerprint", { enumerable: true, get: function() {
      return machine_register_js_1.parseMachineFingerprint;
    } });
    Object.defineProperty(exports2, "parseMachineRegister", { enumerable: true, get: function() {
      return machine_register_js_1.parseMachineRegister;
    } });
    Object.defineProperty(exports2, "parsePrivilegedCapabilityStatus", { enumerable: true, get: function() {
      return machine_register_js_1.parsePrivilegedCapabilityStatus;
    } });
    var files_js_1 = require_files();
    Object.defineProperty(exports2, "FILE_PATH_MAX_LENGTH", { enumerable: true, get: function() {
      return files_js_1.FILE_PATH_MAX_LENGTH;
    } });
    Object.defineProperty(exports2, "FILE_PREVIEW_MAX_BYTES", { enumerable: true, get: function() {
      return files_js_1.FILE_PREVIEW_MAX_BYTES;
    } });
    Object.defineProperty(exports2, "FILE_RANGE_MAX_BYTES", { enumerable: true, get: function() {
      return files_js_1.FILE_RANGE_MAX_BYTES;
    } });
    Object.defineProperty(exports2, "FILE_TEXT_MAX_BYTES", { enumerable: true, get: function() {
      return files_js_1.FILE_TEXT_MAX_BYTES;
    } });
    Object.defineProperty(exports2, "parseFileJobPayload", { enumerable: true, get: function() {
      return files_js_1.parseFileJobPayload;
    } });
    exports2.FileErrorCode = {
      PATH_NOT_FOUND: "PATH_NOT_FOUND",
      PATH_NOT_ALLOWED: "PATH_NOT_ALLOWED",
      PATH_CONFLICT: "PATH_CONFLICT",
      IO_ERROR: "IO_ERROR",
      SIZE_EXCEEDED: "SIZE_EXCEEDED",
      SHA256_MISMATCH: "SHA256_MISMATCH",
      PROTECTED_PATH: "PROTECTED_PATH",
      PERMISSION_DENIED: "PERMISSION_DENIED",
      FILE_BUSY: "FILE_BUSY",
      FILE_MODIFIED: "FILE_MODIFIED",
      BINARY_FILE: "BINARY_FILE",
      UNSUPPORTED_FILE_TYPE: "UNSUPPORTED_FILE_TYPE",
      ELEVATION_UNAVAILABLE: "ELEVATION_UNAVAILABLE",
      EPHEMERAL_CONTENT_LOST: "EPHEMERAL_CONTENT_LOST"
    };
    exports2.AuthErrorCode = {
      AUTH_REQUIRED: "AUTH_REQUIRED",
      AUTH_INVALID: "AUTH_INVALID",
      AUTH_EXPIRED: "AUTH_EXPIRED",
      AUTH_REVOKED: "AUTH_REVOKED",
      IDENTITY_DISABLED: "IDENTITY_DISABLED",
      FORBIDDEN: "FORBIDDEN"
    };
    exports2.AuthTokenErrorCode = {
      SESSION_REQUIRED: "AUTH_SESSION_REQUIRED",
      NOT_FOUND: "AUTH_TOKEN_NOT_FOUND",
      NOT_REVEALABLE: "AUTH_TOKEN_NOT_REVEALABLE",
      KEY_UNAVAILABLE: "AUTH_TOKEN_KEY_UNAVAILABLE"
    };
    exports2.StorageProviderKind = {
      LOCAL: "local"
    };
    exports2.FRP_MAPPING_STATUSES = [
      "provisioning",
      "active",
      "inactive",
      "deleting",
      "error",
      "reconciling"
    ];
    exports2.FRP_ERROR_CODES = [
      "FRPS_DASHBOARD_REQUIRED",
      "FRPS_DASHBOARD_UNREACHABLE",
      "FRPS_DASHBOARD_AUTH_FAILED",
      "FRP_PROXY_NAME_CONFLICT",
      "FRP_PROXY_CONFIRM_TIMEOUT",
      "FRP_PROXY_REMOVE_TIMEOUT",
      "FRP_OPERATION_TIMEOUT",
      "FRP_ROLLBACK_FAILED",
      "FRPC_NOT_FOUND",
      "FRPC_START_FAILED",
      "FRPC_STOP_FAILED",
      "FRP_RECONCILE_BUSY",
      "FRP_RECONCILE_FAILED",
      "FRP_RUNTIME_GENERATION_STALE",
      "FRP_RUNTIME_STATE_INVALID",
      "FRP_RECONCILE_TIMEOUT",
      "FRP_CLIENT_NOT_FOUND",
      "FRP_CLIENT_OFFLINE",
      "FRP_CLIENT_NO_FRP_CAPABILITY",
      "FRP_PORT_OUT_OF_RANGE",
      "FRP_PORT_CONFLICT",
      "FRP_INSTANCE_NOT_FOUND",
      "FRP_INSTANCE_CONFLICT"
    ];
    var FrpProtocolError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "FrpProtocolError";
      }
    };
    exports2.FrpProtocolError = FrpProtocolError;
    exports2.FrpJobType = {
      FRP_CREATE: "frp.create",
      FRP_DELETE: "frp.delete",
      FRP_LIST: "frp.list",
      FRP_RECONCILE: "frp.reconcile"
    };
    exports2.StorageShareErrorCode = {
      FILE_NOT_SHAREABLE: "FILE_NOT_SHAREABLE",
      STORAGE_PROVIDER_MISMATCH: "STORAGE_PROVIDER_MISMATCH",
      STORAGE_SHARE_NOT_FOUND: "STORAGE_SHARE_NOT_FOUND",
      FILE_HAS_ACTIVE_SHARES: "FILE_HAS_ACTIVE_SHARES"
    };
    function parseFrpOperationTimeout(value) {
      const parsed = value === void 0 ? 30 : Number(value);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 300) {
        throw new FrpProtocolError("timeoutSeconds \u5FC5\u987B\u662F 1\u2013300 \u7684\u6574\u6570");
      }
      return parsed;
    }
    function parseFrpMappingCreateRequest(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new FrpProtocolError("FRP \u521B\u5EFA\u8BF7\u6C42\u5FC5\u987B\u662F\u5BF9\u8C61");
      }
      const input = value;
      const allowed = /* @__PURE__ */ new Set([
        "clientId",
        "name",
        "proxyType",
        "localIp",
        "localPort",
        "remotePort",
        "customDomain",
        "frpsInstanceId",
        "timeoutSeconds"
      ]);
      for (const key of Object.keys(input)) {
        if (!allowed.has(key))
          throw new FrpProtocolError(`FRP \u521B\u5EFA\u8BF7\u6C42\u542B\u672A\u77E5\u5B57\u6BB5 ${key}`);
      }
      const clientId = frpString(input.clientId, "clientId", 128);
      const proxyType = input.proxyType;
      if (proxyType !== "tcp" && proxyType !== "http" && proxyType !== "https") {
        throw new FrpProtocolError("proxyType \u5FC5\u987B\u662F tcp\u3001http \u6216 https");
      }
      const localPort = frpPort(input.localPort, "localPort");
      const name = optionalFrpString(input.name, "name", 64, /^[A-Za-z0-9._-]+$/);
      const localIp = optionalFrpString(input.localIp, "localIp", 255, /^[A-Za-z0-9.:%_-]+$/) ?? "127.0.0.1";
      const frpsInstanceId = optionalFrpString(input.frpsInstanceId, "frpsInstanceId", 128);
      const remotePort = input.remotePort === void 0 ? void 0 : frpPort(input.remotePort, "remotePort");
      const customDomain = optionalFrpString(input.customDomain, "customDomain", 253, /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/);
      if (proxyType === "tcp" && customDomain) {
        throw new FrpProtocolError("TCP \u6620\u5C04\u4E0D\u5141\u8BB8 customDomain");
      }
      if (proxyType !== "tcp" && remotePort !== void 0) {
        throw new FrpProtocolError("HTTP/HTTPS \u6620\u5C04\u4E0D\u5141\u8BB8 remotePort");
      }
      if (proxyType !== "tcp" && !customDomain) {
        throw new FrpProtocolError("HTTP/HTTPS \u6620\u5C04\u5FC5\u987B\u63D0\u4F9B customDomain");
      }
      return {
        clientId,
        ...name ? { name } : {},
        proxyType,
        localIp,
        localPort,
        ...remotePort !== void 0 ? { remotePort } : {},
        ...customDomain ? { customDomain } : {},
        ...frpsInstanceId ? { frpsInstanceId } : {},
        timeoutSeconds: parseFrpOperationTimeout(input.timeoutSeconds)
      };
    }
    function frpString(value, field, maxLength, pattern) {
      if (typeof value !== "string" || value.length < 1 || value.length > maxLength || value !== value.trim() || pattern && !pattern.test(value)) {
        throw new FrpProtocolError(`${field} \u683C\u5F0F\u65E0\u6548`);
      }
      return value;
    }
    function optionalFrpString(value, field, maxLength, pattern) {
      return value === void 0 ? void 0 : frpString(value, field, maxLength, pattern);
    }
    function frpPort(value, field) {
      if (!Number.isInteger(value) || value < 1 || value > 65535) {
        throw new FrpProtocolError(`${field} \u5FC5\u987B\u662F 1\u201365535 \u7684\u6574\u6570`);
      }
      return value;
    }
    var frp_runtime_js_1 = require_frp_runtime();
    Object.defineProperty(exports2, "FRP_RECONCILE_PROTOCOL_VERSION", { enumerable: true, get: function() {
      return frp_runtime_js_1.FRP_RECONCILE_PROTOCOL_VERSION;
    } });
    Object.defineProperty(exports2, "parseFrpCapabilityStatus", { enumerable: true, get: function() {
      return frp_runtime_js_1.parseFrpCapabilityStatus;
    } });
    Object.defineProperty(exports2, "parseFrpReconcilePayload", { enumerable: true, get: function() {
      return frp_runtime_js_1.parseFrpReconcilePayload;
    } });
    Object.defineProperty(exports2, "parseFrpReconcileResult", { enumerable: true, get: function() {
      return frp_runtime_js_1.parseFrpReconcileResult;
    } });
    Object.defineProperty(exports2, "parseFrpRuntimeStateAck", { enumerable: true, get: function() {
      return frp_runtime_js_1.parseFrpRuntimeStateAck;
    } });
    Object.defineProperty(exports2, "parseFrpRuntimeStateReport", { enumerable: true, get: function() {
      return frp_runtime_js_1.parseFrpRuntimeStateReport;
    } });
    var feature_js_1 = require_feature();
    Object.defineProperty(exports2, "FEATURE_ERROR_CODES", { enumerable: true, get: function() {
      return feature_js_1.FEATURE_ERROR_CODES;
    } });
    Object.defineProperty(exports2, "FEATURE_SCOPES", { enumerable: true, get: function() {
      return feature_js_1.FEATURE_SCOPES;
    } });
    Object.defineProperty(exports2, "FEATURE_STALE_AFTER_DAYS", { enumerable: true, get: function() {
      return feature_js_1.FEATURE_STALE_AFTER_DAYS;
    } });
    Object.defineProperty(exports2, "FEATURE_STATUSES", { enumerable: true, get: function() {
      return feature_js_1.FEATURE_STATUSES;
    } });
    Object.defineProperty(exports2, "FEATURE_VERIFICATION_SOURCES", { enumerable: true, get: function() {
      return feature_js_1.FEATURE_VERIFICATION_SOURCES;
    } });
    Object.defineProperty(exports2, "FeatureProtocolError", { enumerable: true, get: function() {
      return feature_js_1.FeatureProtocolError;
    } });
    Object.defineProperty(exports2, "getFeatureFreshness", { enumerable: true, get: function() {
      return feature_js_1.getFeatureFreshness;
    } });
    Object.defineProperty(exports2, "parseFeatureContract", { enumerable: true, get: function() {
      return feature_js_1.parseFeatureContract;
    } });
    Object.defineProperty(exports2, "parseFeatureCreateInput", { enumerable: true, get: function() {
      return feature_js_1.parseFeatureCreateInput;
    } });
    Object.defineProperty(exports2, "parseFeatureInputs", { enumerable: true, get: function() {
      return feature_js_1.parseFeatureInputs;
    } });
    Object.defineProperty(exports2, "parseFeatureInvocation", { enumerable: true, get: function() {
      return feature_js_1.parseFeatureInvocation;
    } });
    Object.defineProperty(exports2, "parseFeatureUpdateInput", { enumerable: true, get: function() {
      return feature_js_1.parseFeatureUpdateInput;
    } });
    Object.defineProperty(exports2, "parseFeatureVerificationReport", { enumerable: true, get: function() {
      return feature_js_1.parseFeatureVerificationReport;
    } });
    __exportStar(require_a2a(), exports2);
    __exportStar(require_acp(), exports2);
    __exportStar(require_task_client(), exports2);
    __exportStar(require_mcp(), exports2);
    __exportStar(require_mcp_oauth(), exports2);
    __exportStar(require_proxy(), exports2);
    __exportStar(require_projectforge(), exports2);
    __exportStar(require_vcp_bridge(), exports2);
    __exportStar(require_local_client(), exports2);
    __exportStar(require_vcp_hook_core(), exports2);
    __exportStar(require_event_bus(), exports2);
    __exportStar(require_notification(), exports2);
    __exportStar(require_llm_provider(), exports2);
    __exportStar(require_builtin_agent(), exports2);
    __exportStar(require_solidified_script(), exports2);
    __exportStar(require_storage_resources(), exports2);
  }
});

// ../sdk/dist/aliyundrive.js
function createAliyunDriveApi(client) {
  return {
    verify: (signal) => client.request("POST", "/api/aliyundrive/verify", void 0, signal),
    status: (signal) => client.request("GET", "/api/aliyundrive/status", void 0, signal),
    configure: (input, signal) => client.request("PUT", "/api/aliyundrive/config", input, signal),
    startOAuth: (signal) => client.request("POST", "/api/aliyundrive/oauth/start", void 0, signal),
    completeOAuth: (input, signal) => client.request("POST", "/api/aliyundrive/oauth/complete", input, signal),
    revoke: (signal) => client.request("POST", "/api/aliyundrive/oauth/revoke", void 0, signal)
  };
}

// ../sdk/dist/auth.js
function createAuthApi(client) {
  return {
    login: (input, signal) => client.request("POST", "/api/auth/login", input, signal),
    /** 登录并提取 Cookie；仅供不会自动维护 Cookie 的 Node.js 调用方。 */
    loginSession: async (input, signal) => {
      const { data, response } = await client.requestRaw("POST", "/api/auth/login", {
        body: JSON.stringify(input),
        headers: { "Content-Type": "application/json" },
        signal
      });
      const setCookie = response.headers.get("set-cookie");
      const session = setCookie?.match(/vcpdeck_session=([^;]+)/)?.[1];
      if (!session) {
        throw new Error("Login response did not include a session cookie");
      }
      return { login: data, cookie: `vcpdeck_session=${session}` };
    },
    logout: (signal) => client.request("POST", "/api/auth/logout", void 0, signal),
    me: (signal) => client.request("GET", "/api/auth/me", void 0, signal),
    updateMe: (input, signal) => client.request("PUT", "/api/auth/me", input, signal),
    tokens: {
      list: (signal) => client.request("GET", "/api/auth/tokens", void 0, signal),
      create: (input, signal) => client.request("POST", "/api/auth/tokens", input, signal),
      reveal: (id, signal) => client.request("POST", `/api/auth/tokens/${encodeURIComponent(id)}/reveal`, void 0, signal),
      revoke: (id, signal) => client.request("DELETE", `/api/auth/tokens/${encodeURIComponent(id)}`, void 0, signal)
    }
  };
}
function createIdentitiesApi(client) {
  return {
    list: (signal) => client.request("GET", "/api/identities", void 0, signal),
    create: (input, signal) => client.request("POST", "/api/identities", input, signal),
    disable: (id, signal) => client.request("POST", `/api/identities/${encodeURIComponent(id)}/disable`, void 0, signal),
    enable: (id, signal) => client.request("POST", `/api/identities/${encodeURIComponent(id)}/enable`, void 0, signal)
  };
}

// ../sdk/dist/clients.js
function clientsQuery(status) {
  return status ? `?${new URLSearchParams({ status }).toString()}` : "";
}
function createClientsApi(client) {
  return {
    /**
     * 列表；兼容旧签名 `list(signal?)`，并新增 `list({ status?, signal? })` 状态过滤。
     * 不传 status 保持服务端历史行为（只返回在线机，零破坏）。
     */
    list: (optionsOrSignal, legacySignal) => {
      const options = optionsOrSignal instanceof AbortSignal || optionsOrSignal === void 0 ? { signal: optionsOrSignal } : optionsOrSignal;
      return client.request("GET", `/api/clients${clientsQuery(options.status)}`, void 0, "signal" in options ? options.signal : legacySignal);
    },
    /** 修改客户端别名（全局唯一；重名返回 409）。 */
    rename: (clientId, name, signal) => client.request("PATCH", `/api/clients/${encodeURIComponent(clientId)}/name`, { name }, signal),
    /** 全量替换操作者注解（ADR-0055）；空输入清除。 */
    updateAnnotations: (clientId, annotations, signal) => client.request("PUT", `/api/clients/${encodeURIComponent(clientId)}/annotations`, { annotations }, signal),
    /** 退役预检（ADR-0070）：资源占用摘要与 blocked 原因。 */
    retirePreview: (clientId, signal) => client.request("GET", `/api/clients/${encodeURIComponent(clientId)}/retire-preview`, void 0, signal),
    /** 退役（仅离线机；有活跃资源时必须显式 cleanupResources）。 */
    retire: (clientId, input = {}, signal) => client.request("POST", `/api/clients/${encodeURIComponent(clientId)}/retire`, input, signal),
    /** 恢复已退役机器（回离线池并尽量复用原别名）。 */
    restore: (clientId, signal) => client.request("POST", `/api/clients/${encodeURIComponent(clientId)}/restore`, {}, signal),
    /** 零关联物理 Purge（须已退役且 11 张历史引用表全为 0）。 */
    purge: (clientId, signal) => client.request("DELETE", `/api/clients/${encodeURIComponent(clientId)}`, void 0, signal),
    /** 批量离线 Prune 预览（按离线天数；无 clientIds 锁定）。 */
    prunePreview: (input, signal) => client.request("POST", "/api/clients/prune/preview", input, signal),
    /** 批量离线 Prune 执行（可传 clientIds 锁定预览集）。 */
    pruneRun: (input, signal) => client.request("POST", "/api/clients/prune/run", input, signal)
  };
}

// ../sdk/dist/client-installer.js
function createClientInstallerApi(client) {
  return {
    getConfig: (signal) => client.request("GET", "/api/client-installer/config", void 0, signal),
    updateConfig: (enabled, signal) => client.request("PUT", "/api/client-installer/config", { enabled }, signal),
    preflight: (platform, signal) => {
      const params = new URLSearchParams({ platform });
      return client.request("GET", `/api/client-installer/preflight?${params.toString()}`, void 0, signal);
    },
    bootstrap: (platform, signal) => client.request("POST", "/api/client-installer/bootstrap", { platform }, signal),
    getClientStatus: async (clientId, psk, signal) => {
      const result = await client.requestRaw("GET", `/api/client-installer/clients/${encodeURIComponent(clientId)}/status`, { headers: { "x-vcpdeck-psk": psk }, signal });
      return result.data;
    }
  };
}

// ../sdk/dist/features.js
function createFeaturesApi(client) {
  return {
    list: (params = {}, signal) => {
      const search = new URLSearchParams();
      if (params.clientId)
        search.set("clientId", params.clientId);
      if (params.scope)
        search.set("scope", params.scope);
      if (params.status)
        search.set("status", params.status);
      if (params.page !== void 0)
        search.set("page", String(params.page));
      if (params.pageSize !== void 0)
        search.set("pageSize", String(params.pageSize));
      const query = search.toString();
      return client.request("GET", query ? `/api/features?${query}` : "/api/features", void 0, signal);
    },
    get: (id, signal) => client.request("GET", `/api/features/${encodeURIComponent(id)}`, void 0, signal),
    listByClient: (clientId, signal) => client.request("GET", `/api/clients/${encodeURIComponent(clientId)}/features`, void 0, signal),
    create: (input, signal) => client.request("POST", "/api/features", input, signal),
    update: (id, patch, signal) => client.request("PATCH", `/api/features/${encodeURIComponent(id)}`, patch, signal),
    reportVerification: (id, report, signal) => client.request("POST", `/api/features/${encodeURIComponent(id)}/verifications`, report, signal)
  };
}

// ../sdk/dist/files.js
var import_shared = __toESM(require_dist(), 1);
var FAST_FILE_POLL_DELAYS = [80, 150, 300, 600, 1e3, 2e3];
function createFilesApi(client, jobs) {
  async function run(input, signal, fast = true) {
    const created = await jobs.create(input, signal);
    const job = await jobs.wait(created.jobId, {
      signal,
      ...fast ? { delays: FAST_FILE_POLL_DELAYS } : {}
    });
    if (job.status !== "done")
      throw job;
    return job.result;
  }
  return {
    createUploadSession: (input, signal) => client.request("POST", "/api/files/upload-sessions", input, signal),
    completeUpload: (jobId, body, signal) => client.request("POST", `/api/files/upload-sessions/${encodeURIComponent(jobId)}/complete`, body, signal),
    /** 导出直传会话协商（Client stat 文件后调用） */
    createExportSession: (jobId, size, signal) => client.request("POST", "/api/files/export-sessions", { jobId, size }, signal),
    /** 完成导出直传，返回真实 storage key */
    completeExportUpload: (jobId, uploadedBytes, signal) => client.request("POST", `/api/files/export-sessions/${encodeURIComponent(jobId)}/complete`, { uploadedBytes }, signal),
    /** 续期直传会话指定分片的上传 URL */
    refreshUploadPartUrls: (jobId, partNumbers, signal) => client.request("POST", `/api/files/upload-sessions/${encodeURIComponent(jobId)}/part-urls`, { partNumbers }, signal),
    /** 直传分片进度上报（节流由调用方控制） */
    updateUploadProgress: (jobId, loaded, signal) => client.request("POST", `/api/files/upload-sessions/${encodeURIComponent(jobId)}/progress`, { loaded }, signal),
    roots: async (clientId, signal) => (await run({ clientId, type: "file.roots", payload: {} }, signal)).roots,
    /** 获取根目录列表、常用快捷入口与 Client 真实执行身份摘要。 */
    rootsInfo: (clientId, signal) => run({ clientId, type: "file.roots", payload: {} }, signal),
    list: (clientId, rootDir, path2, signal) => run({ clientId, type: "file.list", payload: { rootDir, path: path2 } }, signal),
    stat: (clientId, rootDir, path2, signal) => run({ clientId, type: "file.stat", payload: { rootDir, path: path2 } }, signal),
    readText: (clientId, rootDir, path2, maxBytes = import_shared.FILE_TEXT_MAX_BYTES, signal) => run({
      clientId,
      type: "file.readText",
      payload: { rootDir, path: path2, maxBytes }
    }, signal),
    /** 分段/尾查只读接口，用于大日志文件秒开与翻页。 */
    readRange: (clientId, payload, signal) => run({
      clientId,
      type: "file.readRange",
      payload: { ...payload }
    }, signal),
    writeText: (clientId, payload, signal) => run({ clientId, type: "file.writeText", payload }, signal),
    /** 创建新文件（若目标已存在则返回 PATH_CONFLICT）。 */
    createFile: (clientId, payload, signal) => run({
      clientId,
      type: "file.writeText",
      payload: {
        rootDir: payload.rootDir,
        path: payload.path,
        content: payload.content ?? "",
        createOnly: true
      }
    }, signal),
    mkdir: (clientId, payload, signal) => run({ clientId, type: "file.mkdir", payload }, signal),
    delete: (clientId, payload, signal) => run({ clientId, type: "file.delete", payload }, signal),
    move: (clientId, payload, signal) => run({ clientId, type: "file.move", payload }, signal),
    export: (clientId, payload, signal) => run({ clientId, type: "file.export", payload }, signal, false),
    import: (clientId, payload, signal) => run({ clientId, type: "file.import", payload }, signal, false)
  };
}

// ../sdk/dist/frp.js
var import_shared2 = __toESM(require_dist(), 1);
var FrpOperationError = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "FrpOperationError";
  }
};
function createFrpApi(client, jobs) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.clientId)
        params.set("clientId", options.clientId);
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/frp/mappings${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    get: (id, signal) => client.request("GET", `/api/frp/mappings/${encodeURIComponent(id)}`, void 0, signal),
    create: (input, signal) => client.request("POST", "/api/frp/mappings", input, signal),
    async createAndWait(input, options = {}) {
      if (!jobs)
        throw new Error("FRP wait requires Jobs API");
      const mapping = await client.request("POST", "/api/frp/mappings", input, options.signal);
      if (!mapping.operationJobId)
        throw new Error("Server \u672A\u8FD4\u56DE FRP operationJobId");
      const job = await jobs.wait(mapping.operationJobId, options);
      if (job.status !== import_shared2.JobStatus.DONE) {
        throw new FrpOperationError(job.errorCode ?? "FRP_OPERATION_FAILED", job.errorMessage ?? "FRP \u6620\u5C04\u521B\u5EFA\u5931\u8D25");
      }
      return client.request("GET", `/api/frp/mappings/${encodeURIComponent(mapping.id)}`, void 0, options.signal);
    },
    delete: (id, optionsOrSignal = {}) => {
      const options = optionsOrSignal instanceof AbortSignal ? { signal: optionsOrSignal } : optionsOrSignal;
      const params = new URLSearchParams();
      if (options.timeoutSeconds) {
        params.set("timeoutSeconds", String(options.timeoutSeconds));
      }
      const query = params.toString();
      return client.request("DELETE", `/api/frp/mappings/${encodeURIComponent(id)}${query ? `?${query}` : ""}`, void 0, options.signal);
    },
    async deleteAndWait(id, options = {}) {
      if (!jobs)
        throw new Error("FRP wait requires Jobs API");
      const params = new URLSearchParams();
      if (options.timeoutSeconds) {
        params.set("timeoutSeconds", String(options.timeoutSeconds));
      }
      const query = params.toString();
      const mapping = await client.request("DELETE", `/api/frp/mappings/${encodeURIComponent(id)}${query ? `?${query}` : ""}`, void 0, options.signal);
      if (!mapping.operationJobId)
        throw new Error("Server \u672A\u8FD4\u56DE FRP operationJobId");
      const job = await jobs.wait(mapping.operationJobId, options);
      if (job.status !== import_shared2.JobStatus.DONE) {
        throw new FrpOperationError(job.errorCode ?? "FRP_OPERATION_FAILED", job.errorMessage ?? "FRP \u6620\u5C04\u5220\u9664\u5931\u8D25");
      }
      return { id, deleted: true };
    },
    instances: {
      list: (options, signal) => {
        const params = new URLSearchParams();
        if (options?.page)
          params.set("page", String(options.page));
        if (options?.pageSize)
          params.set("pageSize", String(options.pageSize));
        const qs = params.toString();
        return client.request("GET", `/api/frp/instances${qs ? `?${qs}` : ""}`, void 0, signal);
      },
      get: (id, signal) => client.request("GET", `/api/frp/instances/${encodeURIComponent(id)}`, void 0, signal),
      create: (input, signal) => client.request("POST", "/api/frp/instances", input, signal),
      update: (id, input, signal) => client.request("PUT", `/api/frp/instances/${encodeURIComponent(id)}`, input, signal),
      delete: (id, signal) => client.request("DELETE", `/api/frp/instances/${encodeURIComponent(id)}`, void 0, signal),
      probe: (id, signal) => client.request("POST", `/api/frp/instances/${encodeURIComponent(id)}/probe`, void 0, signal),
      setDefault: (id, signal) => client.request("POST", `/api/frp/instances/${encodeURIComponent(id)}/set-default`, void 0, signal)
    }
  };
}

// ../sdk/dist/jobs.js
var TERMINAL_STATUSES = /* @__PURE__ */ new Set(["done", "error", "cancelled"]);
function createJobsApi(client) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.clientId)
        params.set("clientId", options.clientId);
      if (options?.status)
        params.set("status", options.status);
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/jobs${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    get: (jobId, signal) => client.request("GET", `/api/jobs/${encodeURIComponent(jobId)}`, void 0, signal),
    /** 获取 Job 输出 spool 全文；output 为 null 表示没有落盘输出。 */
    output: (jobId, signal) => client.request("GET", `/api/jobs/${encodeURIComponent(jobId)}/output`, void 0, signal),
    /**
     * 读取 Job 日志事件链（ADR-0054）。
     *
     * `since` 传上一页的 `nextSeq` 即可增量拉取；返回条数小于 `limit` 表示已到末尾。
     */
    logs: (jobId, options, signal) => {
      const params = new URLSearchParams();
      if (options?.since !== void 0)
        params.set("since", String(options.since));
      if (options?.limit !== void 0)
        params.set("limit", String(options.limit));
      if (options?.level)
        params.set("level", options.level);
      const qs = params.toString();
      return client.request("GET", `/api/jobs/${encodeURIComponent(jobId)}/logs${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    create: (input, signal) => client.request("POST", "/api/jobs", input, signal),
    cancel: (jobId, signal) => client.request("POST", `/api/jobs/${encodeURIComponent(jobId)}/cancel`, void 0, signal),
    async wait(jobId, options = {}) {
      const delays = options.delays?.length ? options.delays : [1e3, 2e3, 5e3];
      for (let attempt = 0; ; attempt++) {
        const delay = delays[Math.min(attempt, delays.length - 1)] ?? 5e3;
        await sleep(delay, options.signal);
        const job = await client.request("GET", `/api/jobs/${encodeURIComponent(jobId)}`, void 0, options.signal);
        options.onUpdate?.(job);
        if (TERMINAL_STATUSES.has(job.status))
          return job;
      }
    }
  };
}
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// ../sdk/dist/git-ssh.js
function createGitSshApi(client) {
  return {
    /**
     * 当前密钥投影；未生成时返回 null。
     *
     * Server 在无密钥时返回 200 空 body，SDK `request` 会解析成 `undefined`；
     * 这里归一化为 `null`，使运行时值与声明类型一致。
     */
    get: async (signal) => await client.request("GET", "/api/git-ssh", void 0, signal) ?? null,
    /** 生成新一代密钥；公钥需人工登记到 Git 服务。 */
    generate: (signal) => client.request("POST", "/api/git-ssh/generate", void 0, signal),
    /** 密钥与每机分发状态。 */
    status: (signal) => client.request("GET", "/api/git-ssh/status", void 0, signal),
    /** 全量替换选机集合。 */
    setTargets: (clientIds, signal) => client.request("PUT", "/api/git-ssh/targets", { clientIds }, signal)
  };
}

// ../sdk/dist/releases.js
function encodeBase64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}
function createReleasesApi(client) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/releases${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    /** 人工强制重试某个客户端的补更；永久失败会被服务端拒绝。 */
    retryClient: (version, clientId, signal) => client.request("POST", `/api/releases/${encodeURIComponent(version)}/clients/${encodeURIComponent(clientId)}/retry`, void 0, signal),
    createUploadSession: (input, signal) => client.request("POST", "/api/releases/uploads", input, signal),
    refreshUploadParts: (sessionId, partNumbers, signal) => client.request("POST", `/api/releases/uploads/${encodeURIComponent(sessionId)}/parts`, { partNumbers }, signal),
    completeUploadSession: (sessionId, uploadedBytes, signal) => client.request("POST", `/api/releases/uploads/${encodeURIComponent(sessionId)}/complete`, { uploadedBytes }, signal),
    /** Local 后端及旧 Server 引导使用的 legacy raw 上传。 */
    upload: async (input, signal) => {
      const params = new URLSearchParams({
        version: input.version,
        platform: input.platform,
        sha256: input.sha256
      });
      if (input.notes)
        params.set("notes", input.notes);
      if (input.scope)
        params.set("scope", input.scope);
      const result = await client.requestRaw("POST", `/api/releases/upload?${params.toString()}`, {
        body: input.archive,
        headers: {
          "Content-Type": input.contentType ?? "application/zip"
        },
        signal,
        duplex: input.duplex
      });
      return result.data;
    },
    cleanupPreview: (signal) => client.request("GET", "/api/releases/cleanup/preview", void 0, signal),
    cleanupRun: (signal) => client.request("POST", "/api/releases/cleanup/run", void 0, signal),
    status: (signal) => client.request("GET", "/api/status", void 0, signal),
    /** 查询 Server 托管的发布签名密钥状态（ADR-0071）。 */
    signingStatus: (signal) => client.request("GET", "/api/releases/signing/status", void 0, signal),
    /** 请求 Server 使用托管私钥对清单规范化字节做 Ed25519 签名（ADR-0071）。 */
    signManifest: (manifest, signal) => client.request("POST", "/api/releases/signing/manifest", { manifest }, signal),
    /** 拉取指定变体最近的历史增量基线清单（ADR-0071）。 */
    listBaselines: (variant, limit, signal) => {
      const params = new URLSearchParams({ variant });
      if (limit !== void 0)
        params.set("limit", String(limit));
      return client.request("GET", `/api/releases/build-assets/baselines?${params.toString()}`, void 0, signal);
    },
    /** 将已发布的 sidecar 清单写入 Server 基线仓库（ADR-0071）。 */
    saveBaseline: (version, variant, manifest, signal) => client.request("PUT", `/api/releases/build-assets/baselines/${encodeURIComponent(variant)}/${encodeURIComponent(version)}`, { manifest }, signal),
    /** 查询 Server 托管的 `musl-pty` 元数据（ADR-0071）。 */
    getMuslPtyMeta: (signal) => client.request("GET", "/api/releases/build-assets/musl-pty/meta", void 0, signal),
    /** 下载 Server 托管的 `musl-pty` 预编译二进制（ADR-0071）。 */
    downloadMuslPtyBinary: async (signal) => {
      const result = await client.requestBinary("GET", "/api/releases/build-assets/musl-pty/binary", { signal });
      return {
        bytes: result.data,
        sha256: result.response.headers.get("x-content-sha256") ?? void 0
      };
    },
    /** 上传本地校验通过的 `musl-pty` 到 Server 托管（ADR-0071）。 */
    uploadMuslPty: async (ptyBytes, meta, signal) => {
      const result = await client.requestRaw("PUT", "/api/releases/build-assets/musl-pty", {
        body: ptyBytes,
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Vcpdeck-Musl-Meta": encodeBase64Utf8(JSON.stringify(meta))
        },
        signal
      });
      return result.data;
    },
    /** 手动按版本号清理当前激活后端的历史归档正文（硬保护版本自动跳过）。 */
    cleanupVersions: (versions, signal) => client.request("POST", "/api/releases/cleanup/versions", { versions }, signal)
  };
}

// ../sdk/dist/storage.js
function createStorageApi(client) {
  return {
    getBackendConfig: (signal) => client.request("GET", "/api/storage/config", void 0, signal),
    createUploadToken: (input, signal) => client.request("POST", "/api/storage/upload-token", input, signal),
    /** 构造受鉴权的稳定下载地址；不提前签发临时 URL。 */
    downloadUrl: (key) => `/api/storage/download-redirect/${encodeURIComponent(key)}`,
    /** 构造受鉴权的安全内联预览地址。 */
    previewUrl: (key) => `/api/storage/preview/${encodeURIComponent(key)}`,
    createDownloadToken: (input, signal) => client.request("POST", "/api/storage/download-token", input, signal),
    delete: (key, signal) => client.request("DELETE", `/api/storage/raw/${encodeURIComponent(key)}`, void 0, signal),
    setBackend: (input, signal) => client.request("PUT", "/api/storage/config", input, signal),
    // ── 存储资源管理 ──
    getStats: (signal) => client.request("GET", "/api/storage/stats", void 0, signal),
    listFiles: (query = {}, signal) => {
      const params = new URLSearchParams();
      if (query.q)
        params.set("q", query.q);
      if (query.namespace)
        params.set("namespace", query.namespace);
      if (query.purpose)
        params.set("purpose", query.purpose);
      if (query.tag)
        params.set("tag", query.tag);
      if (query.category)
        params.set("category", query.category);
      if (query.status)
        params.set("status", query.status);
      if (query.pinned !== void 0)
        params.set("pinned", String(query.pinned));
      if (query.expired !== void 0) {
        params.set("expired", String(query.expired));
      }
      if (query.sortBy)
        params.set("sortBy", query.sortBy);
      if (query.sortOrder)
        params.set("sortOrder", query.sortOrder);
      if (query.page)
        params.set("page", String(query.page));
      if (query.pageSize)
        params.set("pageSize", String(query.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/storage/files${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    getFile: (id, signal) => client.request("GET", `/api/storage/files/${encodeURIComponent(id)}`, void 0, signal),
    uploadFile: async (input, signal) => {
      if (!client.requestRaw) {
        throw new Error("SDK client does not support requestRaw");
      }
      const params = new URLSearchParams({ filename: input.filename });
      if (input.namespace)
        params.set("namespace", input.namespace);
      if (input.purpose)
        params.set("purpose", input.purpose);
      if (input.tags && input.tags.length > 0) {
        params.set("tags", input.tags.join(","));
      }
      if (input.note)
        params.set("note", input.note);
      if (input.pinned !== void 0)
        params.set("pinned", String(input.pinned));
      if (input.ttlSeconds !== void 0) {
        params.set("ttlSeconds", String(input.ttlSeconds));
      }
      if (input.clientId)
        params.set("clientId", input.clientId);
      if (input.mimeType)
        params.set("mimeType", input.mimeType);
      const headers = {
        "Content-Type": "application/octet-stream"
      };
      if (input.mimeType) {
        headers["X-File-Mime-Type"] = input.mimeType;
      }
      const res = await client.requestRaw("POST", `/api/storage/files/upload?${params.toString()}`, {
        body: input.body,
        headers,
        signal,
        duplex: input.duplex
      });
      return res.data;
    },
    updateFile: (id, patch, signal) => client.request("PATCH", `/api/storage/files/${encodeURIComponent(id)}`, patch, signal),
    deleteFile: (id, options = {}, signal) => {
      const qs = options.force ? "?force=true" : "";
      return client.request("DELETE", `/api/storage/files/${encodeURIComponent(id)}${qs}`, void 0, signal);
    },
    batchUpdateFiles: (input, signal) => client.request("POST", "/api/storage/files/batch-update", input, signal),
    batchDeleteFiles: (input, signal) => client.request("POST", "/api/storage/files/batch-delete", input, signal),
    previewGc: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.stalePendingHours !== void 0) {
        params.set("stalePendingHours", String(options.stalePendingHours));
      }
      if (options.includeLocalScan !== void 0) {
        params.set("includeLocalScan", String(options.includeLocalScan));
      }
      const qs = params.toString();
      return client.request("GET", `/api/storage/gc/preview${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    runGc: (input, signal) => client.request("POST", "/api/storage/gc/run", input, signal),
    listReleaseArchives: (signal) => client.request("GET", "/api/storage/releases", void 0, signal),
    downloadBinary: (path2, signal) => {
      if (!client.requestBinary) {
        throw new Error("SDK client does not support requestBinary");
      }
      return client.requestBinary("GET", path2, { signal });
    }
  };
}

// ../sdk/dist/storage-shares.js
function createStorageSharesApi(client) {
  return {
    create: (input, signal) => client.request("POST", "/api/storage/shares", input, signal),
    list: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.fileId)
        params.set("fileId", options.fileId);
      if (options.status)
        params.set("status", options.status);
      if (options.q)
        params.set("q", options.q);
      if (options.sortOrder)
        params.set("sortOrder", options.sortOrder);
      if (options.page)
        params.set("page", String(options.page));
      if (options.pageSize)
        params.set("pageSize", String(options.pageSize));
      const query = params.toString();
      return client.request("GET", `/api/storage/shares${query ? `?${query}` : ""}`, void 0, signal);
    },
    get: (id, signal) => client.request("GET", `/api/storage/shares/${encodeURIComponent(id)}`, void 0, signal),
    revoke: (id, signal) => client.request("DELETE", `/api/storage/shares/${encodeURIComponent(id)}`, void 0, signal),
    batchRevoke: (input, signal) => client.request("POST", "/api/storage/shares/batch-revoke", input, signal),
    purgeInactive: (input, signal) => client.request("POST", "/api/storage/shares/purge-inactive", input, signal)
  };
}

// ../sdk/dist/uuid.js
function randomUUID() {
  const source = globalThis.crypto;
  if (typeof source?.randomUUID === "function") {
    return source.randomUUID();
  }
  const bytes = source.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64;
  bytes[8] = bytes[8] & 63 | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ../sdk/dist/tasks.js
function createTasksApi(client, nextId = randomUUID) {
  async function rpc(method, params, signal) {
    const response = await client.request("POST", "/api/a2a", { jsonrpc: "2.0", id: nextId(), method, params }, signal);
    if ("error" in response) {
      const data = response.error.data;
      throw new VcpDeckApiError(response.error.message, response.error.code, typeof data?.code === "string" ? data.code : void 0, response.error.data);
    }
    return response.result;
  }
  return {
    sendMessage: (params, signal) => rpc("SendMessage", params, signal),
    get: (id, historyLength, signal) => rpc("GetTask", { id, historyLength }, signal),
    list: (params = {}, signal) => rpc("ListTasks", params, signal),
    cancel: (id, signal) => rpc("CancelTask", { id }, signal),
    agentCard: (signal) => client.request("GET", "/api/a2a/agent-card", void 0, signal),
    events: (id, options = {}, signal) => {
      const search = new URLSearchParams();
      if (options.since !== void 0)
        search.set("since", String(options.since));
      if (options.limit !== void 0)
        search.set("limit", String(options.limit));
      const query = search.toString();
      return client.request("GET", `/api/tasks/${encodeURIComponent(id)}/events${query ? `?${query}` : ""}`, void 0, signal);
    },
    deviation: (id, signal) => client.request("GET", `/api/tasks/${encodeURIComponent(id)}/deviation`, void 0, signal)
  };
}

// ../sdk/dist/tailnet.js
var import_shared3 = __toESM(require_dist(), 1);
function isRecord(value) {
  return typeof value === "object" && value !== null;
}
function requireCount(value, field) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`Tailnet \u5206\u9875\u54CD\u5E94\u5B57\u6BB5 ${field} \u4E0D\u5408\u6CD5`);
  }
  return value;
}
function parseKeysPage(raw) {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    throw new Error("Tailnet \u5206\u9875\u54CD\u5E94\u4E0D\u5408\u6CD5");
  }
  return {
    data: raw.data.map((item) => (0, import_shared3.parseTailnetKeyInfo)(item)),
    total: requireCount(raw.total, "total"),
    page: requireCount(raw.page, "page"),
    pageSize: requireCount(raw.pageSize, "pageSize"),
    totalPages: requireCount(raw.totalPages, "totalPages")
  };
}
function createTailnetApi(client) {
  return {
    /** 导入一枚凭据并保存密文；返回不含正文的投影。 */
    importKey: async (input, signal) => {
      const parsed = (0, import_shared3.parseTailnetKeyInput)(input);
      return (0, import_shared3.parseTailnetKeyInfo)(await client.request("POST", "/api/tailnet/keys", {
        name: parsed.name,
        authKey: parsed.authKey,
        declaredReuse: parsed.declaredReuse,
        declaredExpiresAt: parsed.declaredExpiresAt
      }, signal));
    },
    /** 分页列出凭据投影，顺序为最近导入优先。 */
    listKeys: async (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.page !== void 0)
        params.set("page", String(options.page));
      if (options.pageSize !== void 0)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return parseKeysPage(await client.request("GET", `/api/tailnet/keys${qs ? `?${qs}` : ""}`, void 0, signal));
    },
    /** 删除本地密文记录；reserved 中的凭据由 Server 拒绝。 */
    deleteKey: async (id, signal) => {
      const raw = await client.request("DELETE", `/api/tailnet/keys/${encodeURIComponent(id)}`, void 0, signal);
      if (!isRecord(raw) || raw.deleted !== true) {
        throw new Error("Tailnet \u5220\u9664\u54CD\u5E94\u4E0D\u5408\u6CD5");
      }
      return { deleted: true };
    },
    /** 机器 Tailnet 观测与能力状态；离线机器返回历史快照。 */
    status: async (clientId, signal) => (0, import_shared3.parseTailnetStatus)(await client.request("GET", `/api/tailnet/clients/${encodeURIComponent(clientId)}`, void 0, signal)),
    /** 发起管理 Job；正文由 SDK 显式构造，绝不透传调用方多余字段。 */
    manage: async (clientId, payload, signal) => {
      let body;
      if (payload.action === "inspect") {
        body = { action: "inspect" };
      } else if (payload.action === "ensure") {
        body = {
          action: "ensure",
          credentialId: payload.credentialId,
          installIfMissing: payload.installIfMissing,
          // 只有显式确认时才带上：缺省请求体与 0.23.16 及更早逐字相同
          ...payload.allowUncertainReuse === true ? { allowUncertainReuse: true } : {}
        };
      } else {
        throw new Error("Tailnet \u4EFB\u52A1 action \u4E0D\u5408\u6CD5");
      }
      return client.request("POST", `/api/tailnet/clients/${encodeURIComponent(clientId)}/jobs`, body, signal);
    }
  };
}

// ../sdk/dist/terminal.js
function createTerminalsApi(client) {
  const base = (clientId) => `/api/clients/${encodeURIComponent(clientId)}/terminals`;
  const session = (clientId, sessionId) => `${base(clientId)}/${encodeURIComponent(sessionId)}`;
  return {
    /** 列出 Client 实际可用 Shell。 */
    shells: (clientId, signal) => client.request(`GET`, `${base(clientId)}/shells`, void 0, signal),
    /** 会话列表（分页）。 */
    list: (clientId, options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `${base(clientId)}${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    /** 创建终端会话（只允许 shellId/cols/rows）。 */
    create: (clientId, body, signal) => client.request("POST", base(clientId), body, signal),
    /** 会话详情。 */
    get: (clientId, sessionId, signal) => client.request("GET", session(clientId, sessionId), void 0, signal),
    /** 关闭会话（幂等）。 */
    remove: (clientId, sessionId, signal) => client.request("DELETE", session(clientId, sessionId), void 0, signal),
    /** 会话审计分页。 */
    audit: (clientId, sessionId, options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `${session(clientId, sessionId)}/audit${qs ? `?${qs}` : ""}`, void 0, signal);
    }
  };
}

// ../sdk/dist/agents.js
function createAgentsApi(client) {
  return {
    list: (options = {}, signal) => {
      const search = new URLSearchParams();
      if (options.page !== void 0)
        search.set("page", String(options.page));
      if (options.pageSize !== void 0)
        search.set("pageSize", String(options.pageSize));
      const query = search.toString();
      return client.request("GET", `/api/agents${query ? `?${query}` : ""}`, void 0, signal);
    },
    /** 登记一条受控 placement；Server 侧仍会做完整字段校验。 */
    create: (input, signal) => client.request("POST", "/api/agents", input, signal)
  };
}

// ../sdk/dist/mcp.js
function createMcpApi(client) {
  return {
    /** 向指定 Profile 发起单次 MCP JSON-RPC 2.0 POST 调用。 */
    rpc: (profileSlug, body, signal) => client.request("POST", `/api/mcp/${encodeURIComponent(profileSlug)}`, body, signal),
    /** 发起 MCP JSON-RPC 请求并解包 result，遇到 JSON-RPC error 时抛出错误。 */
    async callRpc(profileSlug, method, params, id = 1, signal) {
      const res = await client.request("POST", `/api/mcp/${encodeURIComponent(profileSlug)}`, {
        jsonrpc: "2.0",
        id,
        method,
        ...params !== void 0 ? { params } : {}
      }, signal);
      if (res.error) {
        throw new Error(`MCP RPC error (${res.error.code}): ${res.error.message}`);
      }
      return res.result;
    },
    upstreams: {
      list: (options, signal) => {
        const params = new URLSearchParams();
        if (options?.page)
          params.set("page", String(options.page));
        if (options?.pageSize)
          params.set("pageSize", String(options.pageSize));
        const qs = params.toString();
        return client.request("GET", `/api/mcp-admin/upstreams${qs ? `?${qs}` : ""}`, void 0, signal);
      },
      create: (input, signal) => client.request("POST", "/api/mcp-admin/upstreams", input, signal),
      update: (id, input, signal) => client.request("PATCH", `/api/mcp-admin/upstreams/${encodeURIComponent(id)}`, input, signal),
      delete: (id, signal) => client.request("DELETE", `/api/mcp-admin/upstreams/${encodeURIComponent(id)}`, void 0, signal),
      sync: (idOrSlug, signal) => client.request("POST", `/api/mcp-admin/upstreams/${encodeURIComponent(idOrSlug)}/sync`, void 0, signal),
      listTools: (id, options, signal) => {
        const params = new URLSearchParams();
        if (options?.query)
          params.set("query", options.query);
        if (options?.page)
          params.set("page", String(options.page));
        if (options?.pageSize)
          params.set("pageSize", String(options.pageSize));
        const qs = params.toString();
        return client.request("GET", `/api/mcp-admin/upstreams/${encodeURIComponent(id)}/tools${qs ? `?${qs}` : ""}`, void 0, signal);
      }
    },
    profiles: {
      list: (options, signal) => {
        const params = new URLSearchParams();
        if (options?.page)
          params.set("page", String(options.page));
        if (options?.pageSize)
          params.set("pageSize", String(options.pageSize));
        const qs = params.toString();
        return client.request("GET", `/api/mcp-admin/profiles${qs ? `?${qs}` : ""}`, void 0, signal);
      },
      create: (input, signal) => client.request("POST", "/api/mcp-admin/profiles", input, signal),
      update: (id, input, signal) => client.request("PATCH", `/api/mcp-admin/profiles/${encodeURIComponent(id)}`, input, signal),
      delete: (id, signal) => client.request("DELETE", `/api/mcp-admin/profiles/${encodeURIComponent(id)}`, void 0, signal),
      resolvedTools: (id, signal) => client.request("GET", `/api/mcp-admin/profiles/${encodeURIComponent(id)}/resolved-tools`, void 0, signal)
    },
    auditLogs: {
      list: (options, signal) => {
        const params = new URLSearchParams();
        if (options?.profileSlug)
          params.set("profileSlug", options.profileSlug);
        if (options?.upstreamSlug) {
          params.set("upstreamSlug", options.upstreamSlug);
        }
        if (options?.status)
          params.set("status", options.status);
        if (options?.page)
          params.set("page", String(options.page));
        if (options?.pageSize)
          params.set("pageSize", String(options.pageSize));
        const qs = params.toString();
        return client.request("GET", `/api/mcp-admin/audit-logs${qs ? `?${qs}` : ""}`, void 0, signal);
      }
    },
    oauth: {
      getConfig: (signal) => client.request("GET", "/api/mcp-admin/oauth/config", void 0, signal),
      updateConfig: (input, signal) => client.request("PUT", "/api/mcp-admin/oauth/config", input, signal),
      listClients: (signal) => client.request("GET", "/api/mcp-admin/oauth/clients", void 0, signal),
      deleteClient: (clientId, signal) => client.request("DELETE", `/api/mcp-admin/oauth/clients/${encodeURIComponent(clientId)}`, void 0, signal),
      listTokens: (signal) => client.request("GET", "/api/mcp-admin/oauth/tokens", void 0, signal),
      revokeToken: (tokenId, signal) => client.request("DELETE", `/api/mcp-admin/oauth/tokens/${encodeURIComponent(tokenId)}`, void 0, signal),
      getAuthorizeTx: (txId, signal) => client.request("GET", `/api/mcp/oauth/tx/${encodeURIComponent(txId)}`, void 0, signal),
      approveAuthorizeTx: (txId, signal) => client.request("POST", "/api/mcp/oauth/authorize/approve", { txId }, signal),
      denyAuthorizeTx: (txId, signal) => client.request("POST", "/api/mcp/oauth/authorize/deny", { txId }, signal)
    }
  };
}

// ../sdk/dist/projectforge.js
function createProjectForgeApi(client) {
  return {
    listClients: (signal) => client.request("GET", "/api/projectforge/clients", void 0, signal),
    listProjects: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.clientId)
        params.set("clientId", options.clientId);
      if (options.status)
        params.set("status", options.status);
      if (options.q)
        params.set("q", options.q);
      if (options.includeDeleted)
        params.set("includeDeleted", "true");
      if (options.onlineOnly)
        params.set("onlineOnly", "true");
      if (options.page)
        params.set("page", String(options.page));
      if (options.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/projectforge/projects${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    listAudits: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.clientId)
        params.set("clientId", options.clientId);
      if (options.page)
        params.set("page", String(options.page));
      if (options.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/projectforge/audits${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    listWorkspaces: (clientId, signal) => client.request("GET", `/api/clients/${encodeURIComponent(clientId)}/projectforge/workspaces`, void 0, signal),
    upsertWorkspace: (clientId, input, signal) => client.request("POST", `/api/clients/${encodeURIComponent(clientId)}/projectforge/workspaces`, input, signal),
    removeWorkspace: (clientId, workspaceRef, signal) => client.request("DELETE", `/api/clients/${encodeURIComponent(clientId)}/projectforge/workspaces/${encodeURIComponent(workspaceRef)}`, void 0, signal),
    invoke: (clientId, command, params = {}, options = {}) => client.request("POST", `/api/clients/${encodeURIComponent(clientId)}/projectforge/invoke`, {
      command,
      params,
      ...options.timeoutMs !== void 0 ? { timeoutMs: options.timeoutMs } : {}
    }, options.signal),
    getLocalAuth: (options = {}) => {
      const qs = options.reveal ? "?reveal=true" : "";
      return client.request("GET", `/api/projectforge/local-auth${qs}`, void 0, options.signal);
    },
    setLocalAuth: (token, signal) => client.request("PUT", "/api/projectforge/local-auth", { token }, signal),
    rotateLocalAuth: (signal) => client.request("POST", "/api/projectforge/local-auth/rotate", {}, signal)
  };
}

// ../sdk/dist/proxies.js
function createProxiesApi(client) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/proxies${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    get: (idOrSlug, signal) => client.request("GET", `/api/proxies/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    create: (input, signal) => client.request("POST", "/api/proxies", input, signal),
    update: (idOrSlug, input, signal) => client.request("PATCH", `/api/proxies/${encodeURIComponent(idOrSlug)}`, input, signal),
    delete: (idOrSlug, signal) => client.request("DELETE", `/api/proxies/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    test: (idOrSlug, input, signal) => client.request("POST", `/api/proxies/${encodeURIComponent(idOrSlug)}/test`, input ?? {}, signal),
    /** 显式解析可用代理 URL 与环境变量映射供外部程序复用。 */
    resolve: (idOrSlug, signal) => client.request("POST", `/api/proxies/${encodeURIComponent(idOrSlug)}/resolve`, {}, signal)
  };
}

// ../sdk/dist/vcp-bridge.js
function createVcpBridgeApi(client) {
  return {
    getConfig: (signal) => client.request("GET", "/api/vcp-bridge/config", void 0, signal),
    updateConfig: (input, signal) => client.request("PUT", "/api/vcp-bridge/config", input, signal),
    probeHealth: (signal) => client.request("POST", "/api/vcp-bridge/probe", void 0, signal),
    listAgents: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.page)
        params.set("page", String(options.page));
      if (options.pageSize)
        params.set("pageSize", String(options.pageSize));
      if (options.enabledOnly)
        params.set("enabledOnly", "true");
      if (options.q)
        params.set("q", options.q);
      const qs = params.toString();
      return client.request("GET", `/api/vcp-bridge/agents${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    getAgent: (idOrName, signal) => client.request("GET", `/api/vcp-bridge/agents/${encodeURIComponent(idOrName)}`, void 0, signal),
    createAgent: (input, signal) => client.request("POST", "/api/vcp-bridge/agents", input, signal),
    updateAgent: (idOrName, input, signal) => client.request("PATCH", `/api/vcp-bridge/agents/${encodeURIComponent(idOrName)}`, input, signal),
    deleteAgent: (idOrName, signal) => client.request("DELETE", `/api/vcp-bridge/agents/${encodeURIComponent(idOrName)}`, void 0, signal),
    searchMemory: (input, signal) => client.request("POST", "/api/vcp-bridge/memory/search", input, signal),
    writeDiary: (input, signal) => client.request("POST", "/api/vcp-bridge/diary", input, signal),
    readOneRing: (agentName, options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.limit !== void 0) {
        params.set("limit", String(options.limit));
      }
      if (options.sinceId !== void 0) {
        params.set("sinceId", String(options.sinceId));
      }
      if (options.excludeSource !== void 0 && options.excludeSource.trim()) {
        params.set("excludeSource", options.excludeSource.trim());
      }
      const qs = params.toString();
      return client.request("GET", `/api/vcp-bridge/onering/${encodeURIComponent(agentName)}${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    recordOneRing: (input, signal) => client.request("POST", "/api/vcp-bridge/onering/sync", input, signal),
    listPlugins: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.refresh)
        params.set("refresh", "true");
      const qs = params.toString();
      return client.request("GET", `/api/vcp-bridge/plugins${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    callPlugin: (input, signal) => client.request("POST", "/api/vcp-bridge/plugins/call", input, signal),
    listSkills: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.refresh)
        params.set("refresh", "true");
      const qs = params.toString();
      return client.request("GET", `/api/vcp-bridge/skills${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    getSkill: (name, signal) => client.request("GET", `/api/vcp-bridge/skills/${encodeURIComponent(name)}`, void 0, signal),
    readSkillFile: (name, path2, signal) => {
      const params = new URLSearchParams({ path: path2 });
      return client.request("GET", `/api/vcp-bridge/skills/${encodeURIComponent(name)}/file?${params.toString()}`, void 0, signal);
    }
  };
}

// ../sdk/dist/event-bus.js
function createEventBusApi(client) {
  return {
    publish: (input, signal) => client.request("POST", "/api/event-bus/events", input, signal),
    listEvents: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.domain)
        params.set("domain", options.domain);
      if (options.type)
        params.set("type", options.type);
      if (options.source)
        params.set("source", options.source);
      if (options.subject)
        params.set("subject", options.subject);
      if (options.severity)
        params.set("severity", options.severity);
      if (options.since)
        params.set("since", options.since);
      if (options.page !== void 0)
        params.set("page", String(options.page));
      if (options.pageSize !== void 0) {
        params.set("pageSize", String(options.pageSize));
      }
      const qs = params.toString();
      return client.request("GET", `/api/event-bus/events${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    getEvent: (eventId, signal) => client.request("GET", `/api/event-bus/events/${encodeURIComponent(eventId)}`, void 0, signal),
    listSubscriptions: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.domain)
        params.set("domain", options.domain);
      if (options.targetType)
        params.set("targetType", options.targetType);
      if (options.enabled !== void 0) {
        params.set("enabled", String(options.enabled));
      }
      const qs = params.toString();
      return client.request("GET", `/api/event-bus/subscriptions${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    getSubscription: (idOrName, signal) => client.request("GET", `/api/event-bus/subscriptions/${encodeURIComponent(idOrName)}`, void 0, signal),
    createSubscription: (input, signal) => client.request("POST", "/api/event-bus/subscriptions", input, signal),
    updateSubscription: (idOrName, input, signal) => client.request("PATCH", `/api/event-bus/subscriptions/${encodeURIComponent(idOrName)}`, input, signal),
    deleteSubscription: (idOrName, signal) => client.request("DELETE", `/api/event-bus/subscriptions/${encodeURIComponent(idOrName)}`, void 0, signal),
    listDeliveries: (options = {}, signal) => {
      const params = new URLSearchParams();
      if (options.eventId)
        params.set("eventId", options.eventId);
      if (options.subscriptionId) {
        params.set("subscriptionId", options.subscriptionId);
      }
      if (options.status)
        params.set("status", options.status);
      if (options.targetType)
        params.set("targetType", options.targetType);
      if (options.page !== void 0)
        params.set("page", String(options.page));
      if (options.pageSize !== void 0) {
        params.set("pageSize", String(options.pageSize));
      }
      const qs = params.toString();
      return client.request("GET", `/api/event-bus/deliveries${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    pull: (queue, input = {}, signal) => client.request("POST", `/api/event-bus/queues/${encodeURIComponent(queue)}/pull`, input, signal),
    ack: (deliveryId, input = {}, signal) => client.request("POST", `/api/event-bus/deliveries/${encodeURIComponent(deliveryId)}/ack`, input, signal),
    nack: (deliveryId, input = {}, signal) => client.request("POST", `/api/event-bus/deliveries/${encodeURIComponent(deliveryId)}/nack`, input, signal),
    replay: (deliveryId, signal) => client.request("POST", `/api/event-bus/deliveries/${encodeURIComponent(deliveryId)}/replay`, void 0, signal),
    getProbeConfig: (signal) => client.request("GET", "/api/event-bus/probe-config", void 0, signal),
    updateProbeConfig: (input, signal) => client.request("PATCH", "/api/event-bus/probe-config", input, signal),
    pruneEvents: (input, signal) => client.request("POST", "/api/event-bus/events/prune", input, signal),
    getCatalog: (signal) => client.request("GET", "/api/event-bus/catalog", void 0, signal),
    upsertCatalogAnnotation: (input, signal) => client.request("PUT", "/api/event-bus/catalog/annotations", input, signal),
    previewSubscription: (input, signal) => client.request("POST", "/api/event-bus/subscriptions/preview", input, signal)
  };
}

// ../sdk/dist/notifications.js
function createNotificationsApi(client) {
  return {
    listKinds: (signal) => client.request("GET", "/api/notifications/kinds", void 0, signal),
    listChannels: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/notifications/channels${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    getChannel: (idOrSlug, signal) => client.request("GET", `/api/notifications/channels/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    createChannel: (input, signal) => client.request("POST", "/api/notifications/channels", input, signal),
    updateChannel: (idOrSlug, input, signal) => client.request("PATCH", `/api/notifications/channels/${encodeURIComponent(idOrSlug)}`, input, signal),
    deleteChannel: (idOrSlug, signal) => client.request("DELETE", `/api/notifications/channels/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    testChannel: (idOrSlug, input, signal) => client.request("POST", `/api/notifications/channels/${encodeURIComponent(idOrSlug)}/test`, input ?? {}, signal),
    send: (input, signal) => client.request("POST", "/api/notifications/send", input, signal),
    listLogs: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.channel)
        params.set("channel", options.channel);
      if (options?.status)
        params.set("status", options.status);
      if (options?.source)
        params.set("source", options.source);
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/notifications/logs${qs ? `?${qs}` : ""}`, void 0, signal);
    }
  };
}

// ../sdk/dist/studio-config.js
function createStudioConfigApi(client) {
  return {
    get: (signal) => client.request("GET", "/api/studio-config", void 0, signal),
    update: (input, signal) => client.request("PUT", "/api/studio-config", input, signal),
    pull: (input = {}, signal) => client.request("POST", "/api/studio-config/pull", input, signal),
    push: (input, signal) => client.request("POST", "/api/studio-config/push", input, signal)
  };
}

// ../sdk/dist/llm-providers.js
function createLlmProvidersApi(client) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      if (options?.tier)
        params.set("tier", options.tier);
      const qs = params.toString();
      return client.request("GET", `/api/llm-providers${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    get: (idOrSlug, signal) => client.request("GET", `/api/llm-providers/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    create: (input, signal) => client.request("POST", "/api/llm-providers", input, signal),
    update: (idOrSlug, input, signal) => client.request("PATCH", `/api/llm-providers/${encodeURIComponent(idOrSlug)}`, input, signal),
    delete: (idOrSlug, signal) => client.request("DELETE", `/api/llm-providers/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    test: (idOrSlug, signal) => client.request("POST", `/api/llm-providers/${encodeURIComponent(idOrSlug)}/test`, {}, signal)
  };
}

// ../sdk/dist/builtin-agents.js
function createBuiltinAgentsApi(client) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      if (options?.scope)
        params.set("scope", options.scope);
      const qs = params.toString();
      return client.request("GET", `/api/builtin-agents${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    get: (idOrSlug, signal) => client.request("GET", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    create: (input, signal) => client.request("POST", "/api/builtin-agents", input, signal),
    update: (idOrSlug, input, signal) => client.request("PATCH", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}`, input, signal),
    delete: (idOrSlug, signal) => client.request("DELETE", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}`, void 0, signal),
    listStates: (idOrSlug, signal) => client.request("GET", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}/state`, void 0, signal),
    setState: (idOrSlug, input, signal) => client.request("PUT", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}/state`, input, signal),
    deleteState: (idOrSlug, key, signal) => client.request("DELETE", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}/state/${encodeURIComponent(key)}`, void 0, signal),
    trigger: (idOrSlug, input, signal) => client.request("POST", `/api/builtin-agents/${encodeURIComponent(idOrSlug)}/trigger`, input ?? {}, signal),
    steerTask: (taskId, input, signal) => client.request("POST", `/api/builtin-agents/tasks/${encodeURIComponent(taskId)}/steer`, input, signal)
  };
}

// ../sdk/dist/solidified-scripts.js
function createSolidifiedScriptsApi(client) {
  return {
    list: (options, signal) => {
      const params = new URLSearchParams();
      if (options?.agentSpecId)
        params.set("agentSpecId", options.agentSpecId);
      if (options?.status)
        params.set("status", options.status);
      if (options?.runnerClientId) {
        params.set("runnerClientId", options.runnerClientId);
      }
      if (options?.page)
        params.set("page", String(options.page));
      if (options?.pageSize)
        params.set("pageSize", String(options.pageSize));
      const qs = params.toString();
      return client.request("GET", `/api/solidified-scripts${qs ? `?${qs}` : ""}`, void 0, signal);
    },
    get: (id, signal) => client.request("GET", `/api/solidified-scripts/${encodeURIComponent(id)}`, void 0, signal),
    propose: (input, signal) => client.request("POST", "/api/solidified-scripts", input, signal),
    verify: (id, input, signal) => client.request("POST", `/api/solidified-scripts/${encodeURIComponent(id)}/verify`, input ?? {}, signal),
    approve: (id, input, signal) => client.request("POST", `/api/solidified-scripts/${encodeURIComponent(id)}/approve`, input ?? {}, signal),
    rollback: (id, input, signal) => client.request("POST", `/api/solidified-scripts/${encodeURIComponent(id)}/rollback`, input, signal),
    deprecate: (id, signal) => client.request("POST", `/api/solidified-scripts/${encodeURIComponent(id)}/deprecate`, {}, signal),
    run: (id, input, signal) => client.request("POST", `/api/solidified-scripts/${encodeURIComponent(id)}/run`, input ?? {}, signal)
  };
}

// ../sdk/dist/client.js
var VcpDeckApiError = class extends Error {
  status;
  code;
  details;
  constructor(message, status, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.name = "VcpDeckApiError";
  }
};
var VcpDeckClient = class {
  options;
  fetcher;
  baseUrl;
  jobs;
  files;
  auth;
  identities;
  clients;
  clientInstaller;
  /** 功能目录（ADR-0056）。 */
  features;
  storage;
  storageShares;
  aliyundrive;
  frp;
  /** Git SSH 共享密钥管理（ADR-0037）。 */
  gitSsh;
  releases;
  terminals;
  /** A2A Task 契约（ADR-0057）。 */
  tasks;
  /** Agent placement 只读投影。 */
  agents;
  /** Tailnet 凭据与机器管理（ADR-0062）。 */
  tailnet;
  /** MCP Server 与懒加载网关管理（ADR-0068）。 */
  mcp;
  /** 受管出站代理池（ADR-0074）。 */
  proxies;
  /** 分布式 ProjectForge（ADR-0076）。 */
  projectforge;
  /** VCPToolBox 记忆与 OneRing 桥接（ADR-0077）。 */
  vcpBridge;
  /** 领域事件总线（ADR-0080）。 */
  eventBus;
  /** 统一消息通知系统（ADR-0081）。 */
  notifications;
  /** 跨宿主 Agent Studio 插件统一配置中心（ADR-0087）。 */
  studioConfig;
  /** LLM 模型分级池（ADR-0089）。 */
  llmProviders;
  /** 内置特化子 Agent（ADR-0089）。 */
  builtinAgents;
  /** 纠错脚本固化沉淀（ADR-0089）。 */
  solidifiedScripts;
  /** Remote Dev Session（ADR-0058）。 */
  health = {
    get: (signal) => this.request("GET", "/api/health", void 0, signal)
  };
  constructor(options) {
    this.options = options;
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.jobs = createJobsApi(this);
    this.files = createFilesApi(this, this.jobs);
    this.auth = createAuthApi(this);
    this.identities = createIdentitiesApi(this);
    this.clients = createClientsApi(this);
    this.clientInstaller = createClientInstallerApi(this);
    this.features = createFeaturesApi(this);
    this.storage = createStorageApi(this);
    this.storageShares = createStorageSharesApi(this);
    this.aliyundrive = createAliyunDriveApi(this);
    this.frp = createFrpApi(this, this.jobs);
    this.gitSsh = createGitSshApi(this);
    this.releases = createReleasesApi(this);
    this.terminals = createTerminalsApi(this);
    this.tasks = createTasksApi(this);
    this.agents = createAgentsApi(this);
    this.tailnet = createTailnetApi(this);
    this.mcp = createMcpApi(this);
    this.proxies = createProxiesApi(this);
    this.projectforge = createProjectForgeApi(this);
    this.vcpBridge = createVcpBridgeApi(this);
    this.eventBus = createEventBusApi(this);
    this.notifications = createNotificationsApi(this);
    this.studioConfig = createStudioConfigApi(this);
    this.llmProviders = createLlmProvidersApi(this);
    this.builtinAgents = createBuiltinAgentsApi(this);
    this.solidifiedScripts = createSolidifiedScriptsApi(this);
  }
  /** 当前客户端绑定的 VCPDeck Server Origin（规范化无尾斜杠）。 */
  get serverOrigin() {
    return this.baseUrl;
  }
  /** 发起 JSON REST 请求并归一化失败响应。 */
  async request(method, path2, body, signal) {
    const result = await this.requestRaw(method, path2, {
      body: body === void 0 ? void 0 : JSON.stringify(body),
      headers: body === void 0 ? void 0 : { "Content-Type": "application/json" },
      signal
    });
    return result.data;
  }
  /** 发起原始 body 请求，同时返回响应头供 Node.js 会话等协议使用。 */
  async requestRaw(method, path2, options = {}) {
    const response = await this.performFetch(method, path2, options);
    const text = await response.text();
    const parsed = text ? parseJson(text) : void 0;
    if (!response.ok) {
      throwNormalizedApiError(response, parsed);
    }
    return { data: parsed, response };
  }
  /** 发起二进制下载请求；失败时仍按 VCPDeck JSON 错误体归一化抛出。 */
  async requestBinary(method, path2, options = {}) {
    const response = await this.performFetch(method, path2, options);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const parsed = text ? parseJson(text) : void 0;
      throwNormalizedApiError(response, parsed);
    }
    const buffer = await response.arrayBuffer();
    return { data: new Uint8Array(buffer), response };
  }
  async performFetch(method, path2, options) {
    const headers = { ...options.headers };
    if (this.options.auth.type === "bearer") {
      headers.Authorization = `Bearer ${this.options.auth.token}`;
    } else if (this.options.auth.cookie) {
      headers.Cookie = this.options.auth.cookie;
    }
    try {
      return await this.fetcher(`${this.baseUrl}${path2}`, {
        method,
        signal: options.signal,
        credentials: this.options.auth.type === "cookie" ? "include" : void 0,
        headers,
        body: options.body,
        ...options.duplex ? { duplex: options.duplex } : {}
      });
    } catch (error) {
      if (options.signal?.aborted)
        throw error;
      throw new VcpDeckApiError("Network request failed", 0);
    }
  }
};
function throwNormalizedApiError(response, parsed) {
  const details = isRecord2(parsed) ? parsed : void 0;
  const code = typeof details?.code === "string" ? details.code : void 0;
  const message = typeof details?.message === "string" ? details.message : response.statusText || `HTTP ${response.status}`;
  throw new VcpDeckApiError(message, response.status, code, parsed);
}
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return void 0;
  }
}
function isRecord2(value) {
  return typeof value === "object" && value !== null;
}

// dist/config.js
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);
function parseEnvFile(content) {
  const result = {};
  const lines = content.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#"))
      continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1)
      continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}
function loadConfig(searchDir) {
  const dir = searchDir ?? process.cwd();
  const envPath = import_node_path.default.join(dir, "config.env");
  let envFromFile = {};
  if (import_node_fs.default.existsSync(envPath)) {
    try {
      const content = import_node_fs.default.readFileSync(envPath, "utf-8");
      envFromFile = parseEnvFile(content);
    } catch (err) {
      process.stderr.write(`[VCPDeck] Failed to read config.env: ${err}
`);
    }
  }
  const serverUrl = envFromFile.SERVER_URL || process.env.VCPDECK_SERVER_URL || process.env.SERVER_URL || "";
  const apiToken = envFromFile.API_TOKEN || process.env.VCPDECK_API_TOKEN || process.env.API_TOKEN || "";
  const timeoutStr = envFromFile.REQUEST_TIMEOUT_MS || process.env.REQUEST_TIMEOUT_MS || "300000";
  if (!serverUrl) {
    throw new Error("Missing SERVER_URL in config.env or environment variables");
  }
  if (!apiToken) {
    throw new Error("Missing API_TOKEN in config.env or environment variables");
  }
  const normalizedServerUrl = serverUrl.replace(/\/+$/, "");
  const publicShareBaseUrl = (envFromFile.PUBLIC_SHARE_BASE_URL || process.env.PUBLIC_SHARE_BASE_URL || normalizedServerUrl).replace(/\/+$/, "");
  try {
    const parsed = new URL(publicShareBaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      throw new Error();
  } catch {
    throw new Error("PUBLIC_SHARE_BASE_URL must be a valid HTTP(S) URL");
  }
  const mcpProfile = (envFromFile.MCP_PROFILE || process.env.VCPDECK_MCP_PROFILE || process.env.MCP_PROFILE || "default").trim();
  if (!mcpProfile || /\s/.test(mcpProfile)) {
    throw new Error("MCP_PROFILE must be a non-empty slug without whitespace");
  }
  return {
    serverUrl: normalizedServerUrl,
    apiToken,
    publicShareBaseUrl,
    mcpProfile,
    requestTimeoutMs: Number.parseInt(timeoutStr, 10) || 3e5
  };
}

// dist/handlers/clients.js
async function handleListClients(client) {
  const clients = await client.clients.list();
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(clients, null, 2)
      }
    ],
    messageForAI: `\u6210\u529F\u83B7\u53D6\u673A\u5668\u5217\u8868\uFF0C\u5171 ${clients.length} \u53F0\u673A\u5668\u3002`
  };
}

// dist/utils.js
async function resolveClientId(client, filter) {
  if (!filter)
    throw new Error("Missing client filter");
  const list = await client.clients.list();
  const match = list.find((c) => c.clientId === filter || c.name === filter);
  if (!match) {
    throw new Error(`\u672A\u627E\u5230\u5339\u914D\u7684\u673A\u5668 "${filter}"\uFF0C\u8BF7\u5148\u8C03\u7528 ListClients \u67E5\u770B\u53EF\u7528\u673A\u5668\u5217\u8868\u3002`);
  }
  return match.clientId;
}
async function resolveRootDir(client, clientId, specifiedRoot) {
  if (specifiedRoot)
    return specifiedRoot;
  const roots = await client.files.roots(clientId);
  if (!roots || roots.length === 0) {
    throw new Error(`\u673A\u5668 ${clientId} \u672A\u914D\u7F6E\u4EFB\u4F55\u6388\u6743\u6587\u4EF6\u6839\u76EE\u5F55\u3002`);
  }
  if (roots.length === 1) {
    return roots[0];
  }
  throw new Error(`\u673A\u5668 ${clientId} \u62E5\u6709\u591A\u4E2A\u6388\u6743\u6839\u76EE\u5F55 [${roots.join(", ")}]\uFF0C\u8BF7\u663E\u5F0F\u63D0\u4F9B rootDir \u53C2\u6570\u3002`);
}

// dist/handlers/jobs.js
async function handleListJobs(client, params) {
  const clientFilter = params.clientId || params.clientName || params.client;
  const clientId = clientFilter ? await resolveClientId(client, String(clientFilter)) : void 0;
  const status = params.status ? String(params.status) : void 0;
  const page = params.page ? Number(params.page) : void 0;
  const pageSize = params.pageSize ? Number(params.pageSize) : void 0;
  const jobs = await client.jobs.list({
    clientId,
    status,
    page,
    pageSize
  });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(jobs, null, 2)
      }
    ],
    messageForAI: `\u67E5\u8BE2\u5230 ${jobs.total} \u6761 Job \u8BB0\u5F55 (\u5F53\u524D\u7B2C ${jobs.page}/${jobs.totalPages} \u9875)\u3002`
  };
}
async function handleGetJobOutput(client, params) {
  const jobId = String(params.jobId || "");
  if (!jobId) {
    throw new Error("Missing required parameter: jobId");
  }
  const res = await client.jobs.output(jobId);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: res.output ?? "(\u8BE5 Job \u5C1A\u65E0\u8F93\u51FA\u843D\u76D8\u6216\u65E5\u5FD7\u4E3A\u7A7A)"
      }
    ],
    messageForAI: `\u6210\u529F\u83B7\u53D6 Job ${jobId} \u7684\u5B8C\u6574\u65E5\u5FD7\u8F93\u51FA\u3002`
  };
}
async function handleRunShellJob(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const shellCommand = String(params.shellCommand || params.command || "");
  const timeout = params.timeout ? Number(params.timeout) : void 0;
  if (!clientFilter || !shellCommand) {
    throw new Error("Missing required parameters: clientId (or client), shellCommand");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const job = await client.jobs.create({
    clientId,
    type: "exec",
    payload: {
      command: shellCommand,
      timeout
    }
  });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(job, null, 2)
      }
    ],
    messageForAI: `\u5DF2\u6210\u529F\u5728\u673A\u5668 ${clientId} \u4E0A\u6D3E\u53D1 Shell Job\uFF0CjobId: ${job.jobId}\u3002\u53EF\u4EE5\u4F7F\u7528 GetJob \u6216 GetJobOutput \u67E5\u8BE2\u540E\u7EED\u6267\u884C\u7ED3\u679C\u3002`
  };
}
async function handleGetJob(client, params) {
  const jobId = String(params.jobId || "");
  if (!jobId) {
    throw new Error("Missing required parameter: jobId");
  }
  const job = await client.jobs.get(jobId);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(job, null, 2)
      }
    ],
    messageForAI: `\u5DF2\u83B7\u53D6 Job ${jobId} \u7684\u72B6\u6001\u8BE6\u60C5 (\u5F53\u524D\u72B6\u6001: ${job.status})\u3002`
  };
}
async function handleCancelJob(client, params) {
  const jobId = String(params.jobId || "");
  if (!jobId) {
    throw new Error("Missing required parameter: jobId");
  }
  const job = await client.jobs.cancel(jobId);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(job, null, 2)
      }
    ],
    messageForAI: `\u5DF2\u53D6\u6D88 Job ${jobId}\u3002`
  };
}

// dist/handlers/files.js
async function handleListRoots(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  if (!clientFilter) {
    throw new Error("Missing required parameter: clientId (or client)");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const roots = await client.files.roots(clientId);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(roots, null, 2)
      }
    ],
    messageForAI: `\u673A\u5668 ${clientId} \u6388\u6743\u6587\u4EF6\u6839\u76EE\u5F55\u83B7\u53D6\u6210\u529F: [${roots.join(", ")}]\u3002`
  };
}
async function handleMakeDirectory(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const filePath = String(params.path || "");
  if (!clientFilter || !filePath) {
    throw new Error("Missing required parameters: clientId (or client), path");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  await client.files.mkdir(clientId, { rootDir, path: filePath });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: `Successfully created directory ${filePath}`
      }
    ],
    messageForAI: `\u76EE\u5F55 ${filePath} (\u6839: ${rootDir}) \u521B\u5EFA\u6210\u529F\u3002`
  };
}
async function handleStatFile(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const filePath = String(params.path || "");
  if (!clientFilter || !filePath) {
    throw new Error("Missing required parameters: clientId (or client), path");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  const stat = await client.files.stat(clientId, rootDir, filePath);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(stat, null, 2)
      }
    ],
    messageForAI: `\u6587\u4EF6/\u76EE\u5F55 ${filePath} \u5143\u6570\u636E\u83B7\u53D6\u6210\u529F\u3002`
  };
}
async function handleListDirectory(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const filePath = String(params.path || "");
  if (!clientFilter) {
    throw new Error("Missing required parameter: clientId (or client)");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  const list = await client.files.list(clientId, rootDir, filePath);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(list, null, 2)
      }
    ],
    messageForAI: `\u76EE\u5F55 ${filePath || rootDir} \u6D4F\u89C8\u6210\u529F\u3002`
  };
}
async function handleReadFile(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const filePath = String(params.path || "");
  const limit = params.limit ? Number(params.limit) : void 0;
  if (!clientFilter || !filePath) {
    throw new Error("Missing required parameters: clientId (or client), path");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  const fileData = await client.files.readText(clientId, rootDir, filePath, limit);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: typeof fileData === "string" ? fileData : JSON.stringify(fileData, null, 2)
      }
    ],
    messageForAI: `\u6587\u4EF6 ${filePath} \u8BFB\u53D6\u6210\u529F\u3002`
  };
}
async function handleWriteFile(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const filePath = String(params.path || "");
  const content = String(params.content ?? "");
  if (!clientFilter || !filePath) {
    throw new Error("Missing required parameters: clientId (or client), path");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  await client.files.writeText(clientId, { rootDir, path: filePath, content });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: `Successfully wrote ${content.length} characters to ${filePath}`
      }
    ],
    messageForAI: `\u6587\u4EF6 ${filePath} \u5199\u5165\u6210\u529F\u3002`
  };
}
async function handleDeleteFile(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const filePath = String(params.path || "");
  if (!clientFilter || !filePath) {
    throw new Error("Missing required parameters: clientId (or client), path");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  await client.files.delete(clientId, { rootDir, path: filePath });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: `Successfully deleted ${filePath}`
      }
    ],
    messageForAI: `\u6587\u4EF6 ${filePath} \u5220\u9664\u6210\u529F\u3002`
  };
}
async function handleMoveFile(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const source = String(params.source || "");
  const target = String(params.target || "");
  if (!clientFilter || !source || !target) {
    throw new Error("Missing required parameters: clientId (or client), source, target");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const rootDir = await resolveRootDir(client, clientId, params.rootDir ? String(params.rootDir) : void 0);
  await client.files.move(clientId, {
    rootDir,
    source,
    destination: target
  });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: `Successfully moved from ${source} to ${target}`
      }
    ],
    messageForAI: `\u6587\u4EF6\u5DF2\u6210\u529F\u4ECE ${source} \u79FB\u52A8\u5230 ${target}\u3002`
  };
}

// dist/handlers/frp.js
async function handleListFrpInstances(client, params) {
  const page = params.page ? Number(params.page) : void 0;
  const pageSize = params.pageSize ? Number(params.pageSize) : void 0;
  const instances = await client.frp.instances.list({ page, pageSize });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(instances, null, 2)
      }
    ],
    messageForAI: `FRP \u5B9E\u4F8B\u5217\u8868\u83B7\u53D6\u6210\u529F\uFF0C\u5171 ${instances.total} \u4E2A\u5B9E\u4F8B\u3002`
  };
}
async function handleGetFrpMapping(client, params) {
  const mappingId = String(params.mappingId || "");
  if (!mappingId) {
    throw new Error("Missing required parameter: mappingId");
  }
  const mapping = await client.frp.get(mappingId);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(mapping, null, 2)
      }
    ],
    messageForAI: `FRP \u6620\u5C04 ${mappingId} \u8BE6\u60C5\u83B7\u53D6\u6210\u529F\u3002`
  };
}
async function handleListFrpMappings(client, params = {}) {
  const clientFilter = params.clientId || params.clientName || params.client;
  const clientId = clientFilter ? await resolveClientId(client, String(clientFilter)) : void 0;
  const page = params.page ? Number(params.page) : void 0;
  const pageSize = params.pageSize ? Number(params.pageSize) : void 0;
  const mappings = await client.frp.list({ clientId, page, pageSize });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(mappings, null, 2)
      }
    ],
    messageForAI: `FRP \u6620\u5C04\u5217\u8868\u83B7\u53D6\u6210\u529F\uFF0C\u5171 ${mappings.total} \u6761\u3002`
  };
}
async function handleCreateFrpMapping(client, params) {
  const clientFilter = String(params.clientId || params.clientName || params.client || "");
  const localPort = Number(params.localPort);
  const remotePort = Number(params.remotePort);
  const proxyType = params.proxyType || params.type || "tcp";
  if (!clientFilter || !localPort) {
    throw new Error("Missing required parameters: clientId (or client), localPort");
  }
  const clientId = await resolveClientId(client, clientFilter);
  const mapping = await client.frp.create({
    clientId,
    localPort,
    remotePort: remotePort || void 0,
    proxyType
  });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(mapping, null, 2)
      }
    ],
    messageForAI: `FRP \u7AEF\u53E3\u6620\u5C04\u521B\u5EFA\u6210\u529F (${localPort} -> ${remotePort || "auto"})\u3002`
  };
}
async function handleDeleteFrpMapping(client, params) {
  const mappingId = String(params.mappingId || "");
  if (!mappingId) {
    throw new Error("Missing required parameter: mappingId");
  }
  await client.frp.delete(mappingId);
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: `Successfully deleted FRP mapping ${mappingId}`
      }
    ],
    messageForAI: `FRP \u7AEF\u53E3\u6620\u5C04 ${mappingId} \u5DF2\u5220\u9664\u3002`
  };
}

// dist/handlers/storage.js
async function handleGetStorageStatus(client) {
  const status = await client.storage.getBackendConfig();
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(status, null, 2)
      }
    ],
    messageForAI: "\u5B58\u50A8\u540E\u7AEF\u72B6\u6001\u67E5\u8BE2\u6210\u529F\u3002"
  };
}

// dist/handlers/releases.js
async function handleListReleases(client, params) {
  const page = params.page ? Number(params.page) : void 0;
  const pageSize = params.pageSize ? Number(params.pageSize) : void 0;
  const releases = await client.releases.list({ page, pageSize });
  return {
    status: "success",
    content: [
      {
        type: "text",
        text: JSON.stringify(releases, null, 2)
      }
    ],
    messageForAI: `\u6210\u529F\u83B7\u53D6 Release \u7248\u672C\u5217\u8868\uFF0C\u5171 ${releases.total} \u6761\u8BB0\u5F55\u3002`
  };
}

// dist/handlers/share.js
var EXPORT_WAIT_MS = 24e4;
var SHARE_STATUSES = ["active", "revoked", "invalid"];
function textParam(value) {
  return typeof value === "string" ? value : "";
}
function optionalText(value) {
  const text = textParam(value).trim();
  return text || void 0;
}
function numberParam(value) {
  if (value === void 0 || value === null || value === "")
    return void 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : void 0;
}
function normalizeBaseUrl(candidate) {
  const trimmed = candidate.trim();
  if (!trimmed) {
    throw new Error("PUBLIC_SHARE_BASE_URL is required (or pass baseUrl for this call)");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("baseUrl (or PUBLIC_SHARE_BASE_URL) must be a valid HTTP(S) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("baseUrl (or PUBLIC_SHARE_BASE_URL) must be a valid HTTP(S) URL");
  }
  return trimmed.replace(/\/+$/, "");
}
function publicUrl(base, sharePath) {
  return new URL(sharePath, `${base}/`).toString();
}
function exportPendingError(jobId, waitedMs) {
  const waited = waitedMs === void 0 ? "\u5C1A\u672A\u5B8C\u6210" : `\u5728 ${Math.round(waitedMs / 1e3)} \u79D2\u5185\u672A\u5B8C\u6210`;
  return new Error(`\u5BFC\u51FA Job ${jobId} ${waited}\uFF0C\u8FDC\u7AEF\u5BFC\u51FA\u4ECD\u5728\u7EE7\u7EED\u3002\u8BF7\u52FF\u91CD\u590D\u5BFC\u51FA\uFF1B\u7A0D\u540E\u8C03\u7528 ShareFile \u5E76\u4F20\u5165 jobId="${jobId}" \u8865\u5EFA\u5206\u4EAB\u94FE\u63A5\u3002`);
}
function fileIdFromExportJob(job) {
  if (job.type !== "file.export") {
    throw new Error(`Job ${job.jobId} \u7684\u7C7B\u578B\u662F ${job.type}\uFF0C\u4E0D\u662F file.export\uFF0C\u65E0\u6CD5\u7528\u4E8E\u521B\u5EFA\u5206\u4EAB\u94FE\u63A5\u3002`);
  }
  if (job.status !== "done") {
    if (job.status === "error" || job.status === "cancelled") {
      const detail = job.errorMessage || job.errorCode || "\u672A\u77E5\u539F\u56E0";
      throw new Error(`\u5BFC\u51FA Job ${job.jobId} \u672A\u6210\u529F\uFF08\u72B6\u6001: ${job.status}\uFF09\uFF1A${detail}`);
    }
    throw exportPendingError(job.jobId);
  }
  const fileId = job.result?.fileId;
  if (typeof fileId !== "string" || fileId.length === 0) {
    throw new Error(`\u5BFC\u51FA Job ${job.jobId} \u672A\u8FD4\u56DE fileId\uFF0C\u65E0\u6CD5\u521B\u5EFA\u5206\u4EAB\u94FE\u63A5\u3002`);
  }
  return fileId;
}
async function waitForExport(client, jobId, waitMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), waitMs);
  try {
    return await client.jobs.wait(jobId, { signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted)
      throw exportPendingError(jobId, waitMs);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
async function handleShareFile(client, params, defaultBaseUrl) {
  const baseUrl = normalizeBaseUrl(optionalText(params.baseUrl) ?? defaultBaseUrl);
  const explicitFileId = optionalText(params.fileId);
  const explicitJobId = optionalText(params.jobId);
  const clientFilter = optionalText(params.clientId) ?? optionalText(params.clientName) ?? optionalText(params.client);
  const filePath = textParam(params.path);
  if (explicitFileId && explicitJobId) {
    throw new Error("fileId and jobId cannot be used together");
  }
  if (explicitFileId && (clientFilter || filePath)) {
    throw new Error("fileId cannot be combined with clientId/client or path");
  }
  if (explicitJobId && (clientFilter || filePath)) {
    throw new Error("jobId cannot be combined with clientId/client or path");
  }
  if (!explicitFileId && !explicitJobId && (!clientFilter || !filePath)) {
    throw new Error("Missing required parameters: fileId, jobId, or clientId (or client) + path");
  }
  let fileId = explicitFileId;
  let jobId = explicitJobId;
  if (!fileId && jobId) {
    fileId = fileIdFromExportJob(await client.jobs.get(jobId));
  } else if (!fileId) {
    if (!clientFilter || !filePath) {
      throw new Error("Missing required parameters: fileId, jobId, or clientId (or client) + path");
    }
    const clientId = await resolveClientId(client, clientFilter);
    const rootDir = await resolveRootDir(client, clientId, optionalText(params.rootDir));
    const created = await client.jobs.create({
      clientId,
      type: "file.export",
      payload: { rootDir, path: filePath }
    });
    jobId = created.jobId;
    const job = await waitForExport(client, created.jobId, EXPORT_WAIT_MS);
    fileId = fileIdFromExportJob(job);
  }
  if (!fileId) {
    throw new Error("Unable to resolve fileId for share");
  }
  const share = await client.storageShares.create({ fileId });
  const url = publicUrl(baseUrl, share.sharePath);
  const content = [
    {
      type: "text",
      text: `[\u4E0B\u8F7D ${share.filename}](<${url}>)
\u5206\u4EAB ID: ${share.id}`
    }
  ];
  const jobHint = jobId ? `\uFF0C\u5BFC\u51FA Job: ${jobId}` : "";
  return {
    status: "success",
    content,
    messageForAI: `\u6587\u4EF6 ${share.filename} \u5DF2\u521B\u5EFA\u516C\u5F00\u4E0B\u8F7D\u94FE\u63A5\uFF08\u5206\u4EAB ID: ${share.id}\uFF0CfileId: ${fileId}${jobHint}\uFF09\u3002\u94FE\u63A5\u65E0\u9700\u8BA4\u8BC1\u3001\u9664\u64A4\u9500\u5916\u957F\u671F\u6709\u6548\uFF1B\u64A4\u9500\u8BF7\u8C03\u7528 RevokeShare\u3002`
  };
}
async function handleDownloadFile(client, params, baseUrl) {
  return handleShareFile(client, params, baseUrl);
}
async function handleListShares(client, params) {
  const rawStatus = optionalText(params.status);
  let status;
  if (rawStatus) {
    if (!SHARE_STATUSES.includes(rawStatus)) {
      throw new Error(`Invalid status "${rawStatus}"; expected one of: ${SHARE_STATUSES.join(", ")}`);
    }
    status = rawStatus;
  }
  const shares = await client.storageShares.list({
    fileId: optionalText(params.fileId),
    status,
    page: numberParam(params.page),
    pageSize: numberParam(params.pageSize)
  });
  return {
    status: "success",
    content: [{ type: "text", text: JSON.stringify(shares, null, 2) }],
    messageForAI: `\u67E5\u8BE2\u5230 ${shares.total} \u6761\u516C\u5F00\u5206\u4EAB\u8BB0\u5F55\uFF08\u7B2C ${shares.page}/${shares.totalPages} \u9875\uFF09\u3002`
  };
}
async function handleRevokeShare(client, params) {
  const shareId = optionalText(params.shareId) ?? optionalText(params.id);
  if (!shareId) {
    throw new Error("Missing required parameter: shareId");
  }
  const share = await client.storageShares.revoke(shareId);
  return {
    status: "success",
    content: [{ type: "text", text: JSON.stringify(share, null, 2) }],
    messageForAI: `\u5DF2\u64A4\u9500\u5206\u4EAB ${shareId}\uFF08\u72B6\u6001: ${share.status}\uFF09\u3002\u8BE5\u94FE\u63A5\u5DF2\u4E0D\u53EF\u7528\u3002`
  };
}

// dist/handlers/mcp.js
var import_shared4 = __toESM(require_dist(), 1);
function asOptionalString(value) {
  if (typeof value !== "string")
    return void 0;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : void 0;
}
function asRequiredString(value, field) {
  const parsed = asOptionalString(value);
  if (!parsed) {
    throw new Error(`Missing required parameter: ${field}`);
  }
  return parsed;
}
function parseOptionalInt(value, field) {
  if (value === void 0 || value === null || value === "")
    return void 0;
  const num = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(num)) {
    throw new Error(`Parameter "${field}" must be an integer`);
  }
  return num;
}
function parseOptionalBoolean(value, field) {
  if (value === void 0 || value === null || value === "")
    return void 0;
  if (typeof value === "boolean")
    return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true" || lower === "1")
      return true;
    if (lower === "false" || lower === "0")
      return false;
  }
  throw new Error(`Parameter "${field}" must be a boolean (true/false)`);
}
function parseNamesParam(value) {
  if (Array.isArray(value)) {
    const list2 = value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean);
    if (list2.length === 0)
      throw new Error('Parameter "names" must not be empty');
    return list2;
  }
  const raw = asRequiredString(value, "names");
  if (raw.startsWith("[")) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('Parameter "names" contains invalid JSON array');
    }
    if (!Array.isArray(parsed)) {
      throw new Error('Parameter "names" must be a JSON array or comma-separated list');
    }
    return parseNamesParam(parsed);
  }
  const list = raw.split(",").map((item) => item.trim()).filter(Boolean);
  if (list.length === 0)
    throw new Error('Parameter "names" must not be empty');
  return list;
}
function parseArgumentsParam(value) {
  if (value === void 0 || value === null || value === "")
    return {};
  if (typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed)
      return {};
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Parameter "arguments" must be a valid JSON object string');
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error('Parameter "arguments" must decode to a JSON object');
    }
    return parsed;
  }
  throw new Error('Parameter "arguments" must be a JSON object or JSON string');
}
function extractMcpText(result) {
  const parts = Array.isArray(result.content) ? result.content.map((item) => item.type === "text" ? item.text : JSON.stringify(item)) : [];
  return parts.join("\n") || JSON.stringify(result);
}
async function invokeGatewayMeta(client, profile, metaToolName, args, successMessage) {
  const result = await client.mcp.callRpc(profile, "tools/call", {
    name: metaToolName,
    arguments: args
  });
  const text = extractMcpText(result);
  if (result.isError) {
    throw new Error(text);
  }
  return {
    status: "success",
    content: [{ type: "text", text }],
    messageForAI: successMessage
  };
}
function resolveProfile(params, defaultProfile) {
  return asOptionalString(params.profile) ?? defaultProfile ?? import_shared4.MCP_DEFAULT_PROFILE_SLUG;
}
async function handleMcpListCatalog(client, params, defaultProfile) {
  const profile = resolveProfile(params, defaultProfile);
  const upstream = asOptionalString(params.upstream);
  const offset = parseOptionalInt(params.offset, "offset");
  const limit = parseOptionalInt(params.limit, "limit");
  return invokeGatewayMeta(client, profile, "mcp_list_catalog", {
    ...upstream !== void 0 ? { upstream } : {},
    ...offset !== void 0 ? { offset } : {},
    ...limit !== void 0 ? { limit } : {}
  }, upstream ? `\u5DF2\u5217\u51FA MCP \u4E0A\u6E38 "${upstream}" \u7684\u5DE5\u5177\u76EE\u5F55\u6458\u8981\u3002` : `\u5DF2\u83B7\u53D6\u7F51\u5173 "${profile}" \u7684 MCP \u670D\u52A1\u76EE\u5F55\u6982\u89C8\u3002`);
}
async function handleMcpSearchTools(client, params, defaultProfile) {
  const profile = resolveProfile(params, defaultProfile);
  const query = asRequiredString(params.query, "query");
  const upstream = asOptionalString(params.upstream);
  const limit = parseOptionalInt(params.limit, "limit");
  const includeSchema = parseOptionalBoolean(params.includeSchema, "includeSchema");
  return invokeGatewayMeta(client, profile, "mcp_search_tools", {
    query,
    ...upstream !== void 0 ? { upstream } : {},
    ...limit !== void 0 ? { limit } : {},
    ...includeSchema !== void 0 ? { includeSchema } : {}
  }, `\u5DF2\u5728\u7F51\u5173 "${profile}" \u5B8C\u6210\u5173\u952E\u8BCD "${query}" \u7684\u5DE5\u5177\u68C0\u7D22\u3002`);
}
async function handleMcpDescribeTools(client, params, defaultProfile) {
  const profile = resolveProfile(params, defaultProfile);
  const names = parseNamesParam(params.names);
  return invokeGatewayMeta(client, profile, "mcp_describe_tools", { names }, `\u5DF2\u83B7\u53D6 ${names.length} \u4E2A MCP \u5DE5\u5177\u7684\u7CBE\u7B80\u53C2\u6570 Schema\u3002`);
}
async function handleMcpCallTool(client, params, defaultProfile) {
  const profile = resolveProfile(params, defaultProfile);
  const name = asRequiredString(params.name, "name");
  const args = parseArgumentsParam(params.arguments);
  return invokeGatewayMeta(client, profile, "mcp_call_tool", { name, arguments: args }, `\u5DF2\u901A\u8FC7 MCP \u7F51\u5173 "${profile}" \u6267\u884C\u5DE5\u5177 "${name}"\u3002`);
}

// dist/dispatcher.js
var VCP_MANIFEST_COMMANDS = [
  "McpListCatalog",
  "McpSearchTools",
  "McpDescribeTools",
  "McpCallTool"
];
var VCP_LEGACY_COMMANDS = [
  "ListClients",
  "ListJobs",
  "GetJob",
  "GetJobOutput",
  "RunShellJob",
  "CancelJob",
  "ListRoots",
  "ListDirectory",
  "StatFile",
  "ReadFile",
  "WriteFile",
  "MakeDirectory",
  "DeleteFile",
  "MoveFile",
  "ListFrpInstances",
  "ListFrpMappings",
  "GetFrpMapping",
  "CreateFrpMapping",
  "DeleteFrpMapping",
  "GetStorageStatus",
  "ShareFile",
  "ListShares",
  "RevokeShare",
  "ListReleases",
  "DownloadFile"
];
var VCP_COMMANDS = [
  ...VCP_MANIFEST_COMMANDS,
  ...VCP_LEGACY_COMMANDS
];
async function dispatchCommand(client, req, optionsOrBaseUrl) {
  const dispatchOptions = typeof optionsOrBaseUrl === "string" ? { publicShareBaseUrl: optionsOrBaseUrl } : optionsOrBaseUrl ?? {};
  const publicShareBaseUrl = dispatchOptions.publicShareBaseUrl ?? "";
  const mcpProfile = dispatchOptions.mcpProfile;
  const { command, params: _nested, maid: _maid, ...flat } = req;
  const params = { ...flat, ..._nested ?? {} };
  switch (command) {
    case "McpListCatalog":
      return handleMcpListCatalog(client, params, mcpProfile);
    case "McpSearchTools":
      return handleMcpSearchTools(client, params, mcpProfile);
    case "McpDescribeTools":
      return handleMcpDescribeTools(client, params, mcpProfile);
    case "McpCallTool":
      return handleMcpCallTool(client, params, mcpProfile);
    case "ListClients":
      return handleListClients(client);
    case "ListJobs":
      return handleListJobs(client, params);
    case "GetJob":
      return handleGetJob(client, params);
    case "GetJobOutput":
      return handleGetJobOutput(client, params);
    case "RunShellJob":
      return handleRunShellJob(client, params);
    case "CancelJob":
      return handleCancelJob(client, params);
    case "ListRoots":
      return handleListRoots(client, params);
    case "ListDirectory":
      return handleListDirectory(client, params);
    case "StatFile":
      return handleStatFile(client, params);
    case "ReadFile":
      return handleReadFile(client, params);
    case "WriteFile":
      return handleWriteFile(client, params);
    case "MakeDirectory":
      return handleMakeDirectory(client, params);
    case "DeleteFile":
      return handleDeleteFile(client, params);
    case "MoveFile":
      return handleMoveFile(client, params);
    case "ListFrpInstances":
      return handleListFrpInstances(client, params);
    case "ListFrpMappings":
      return handleListFrpMappings(client, params);
    case "GetFrpMapping":
      return handleGetFrpMapping(client, params);
    case "CreateFrpMapping":
      return handleCreateFrpMapping(client, params);
    case "DeleteFrpMapping":
      return handleDeleteFrpMapping(client, params);
    case "GetStorageStatus":
      return handleGetStorageStatus(client);
    case "ShareFile":
      return handleShareFile(client, params, publicShareBaseUrl);
    case "ListShares":
      return handleListShares(client, params);
    case "RevokeShare":
      return handleRevokeShare(client, params);
    case "ListReleases":
      return handleListReleases(client, params);
    case "DownloadFile":
      return handleDownloadFile(client, params, publicShareBaseUrl);
    default:
      throw new Error(`Unknown command identifier: "${command}"`);
  }
}

// dist/index.js
function sendResponse(response) {
  const payload = {
    status: response.status,
    result: {
      content: response.content || response.result?.content || []
    },
    messageForAI: response.messageForAI,
    content: response.content || response.result?.content || []
  };
  process.stdout.write(JSON.stringify(payload));
}
function sendError(err) {
  const message = err instanceof Error ? err.message : String(err);
  const response = {
    status: "error",
    error: message,
    result: {
      content: [
        {
          type: "text",
          text: message
        }
      ]
    },
    messageForAI: `\u6267\u884C\u5931\u8D25: ${message}`
  };
  process.stdout.write(JSON.stringify(response));
}
async function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      resolve(data);
    });
    process.stdin.on("error", (err) => {
      reject(err);
    });
  });
}
async function main() {
  let rawInput = "";
  try {
    rawInput = await readStdin();
    if (!rawInput.trim()) {
      throw new Error("No input received on stdin");
    }
    let req;
    try {
      req = JSON.parse(rawInput);
    } catch {
      throw new Error(`Invalid JSON input: ${rawInput}`);
    }
    const config = loadConfig();
    const client = new VcpDeckClient({
      baseUrl: config.serverUrl,
      auth: {
        type: "bearer",
        token: config.apiToken
      }
    });
    const res = await dispatchCommand(client, req, {
      publicShareBaseUrl: config.publicShareBaseUrl,
      mcpProfile: config.mcpProfile
    });
    sendResponse(res);
  } catch (err) {
    process.stderr.write(`[VCPDeck] Error: ${err}
`);
    sendError(err);
  }
}
main().catch((err) => {
  process.stderr.write(`[VCPDeck] Fatal: ${err}
`);
  process.exit(1);
});
