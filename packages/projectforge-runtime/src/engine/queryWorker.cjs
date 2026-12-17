'use strict';
/**
 * ProjectForge queryWorker.cjs
 *
 * One query per process. The parent process owns the read-only primitives and
 * speaks JSON-only IPC with this worker:
 *
 *   parent -> worker : { type: 'exec', code, maxPrimitiveSteps, maxOutputBytes }
 *   worker -> parent : { type: 'rpc', id, op, argsJson }
 *   parent -> worker : { type: 'rpc_res', id, ok: true, json } | { id, ok: false, message }
 *   worker -> parent : { type: 'result', ok: true, json } | { ok: false, code, message }
 *
 * The model code is compiled and executed inside a fresh V8 context. The
 * context only receives a JSON-string bridge; no host object, host q handle,
 * host Promise, host console, require(), process, fs or child_process handle is
 * injected. This is a resource-isolation layer, not a general security sandbox:
 * the enclosing process is still a separate short-lived Node process with a
 * 128 MiB V8 heap limit, and the parent applies the wall-clock limit and
 * process-tree kill.
 */
const vm = require('node:vm');
const {
    softTruncateJson,
    TRUNCATION_HINT,
} = require('./queryTruncation.cjs');

const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024;
const DEFAULT_MAX_PRIMITIVE_STEPS = 256;
const ERROR_BYTES = 8 * 1024;

function positiveInt(value, fallback, min = 1) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.floor(n));
}

/** UTF-8 safe truncation for error strings. */
function truncateUtf8(str, maxBytes = ERROR_BYTES) {
    const text = String(str == null ? '' : str);
    const limit = Math.min(ERROR_BYTES, positiveInt(maxBytes, ERROR_BYTES, 1));
    if (Buffer.byteLength(text, 'utf8') <= limit) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= Math.max(0, limit - 16)) lo = mid;
        else hi = mid - 1;
    }
    return text.slice(0, lo) + '...(truncated)';
}

// 结构化软截断（Max-Min Water-Filling 等比缩水）已抽到 ./queryTruncation.cjs；本文件只保留错误串截断。

/**
 * The bootstrap is stringified into the fresh VM context. It must not close
 * over any host variable: its only input is __bridge, deleted from globalThis
 * both deleted from globalThis before model code is compiled.
 */
function vmBootstrap() {
    'use strict';
    const bridge = globalThis.__bridge;
    delete globalThis.__bridge;

    const noop = () => {};
    globalThis.console = Object.freeze({
        log: noop, info: noop, warn: noop, error: noop, debug: noop, trace: noop,
    });

    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

    const FILE_ENTRY_STRING_METHODS = [
        'startsWith', 'endsWith', 'includes', 'split', 'slice', 'substring',
        'substr', 'replace', 'replaceAll', 'match', 'matchAll', 'search',
        'toLowerCase', 'toUpperCase', 'trim', 'trimStart', 'trimEnd',
        'indexOf', 'lastIndexOf', 'charAt', 'charCodeAt', 'at',
        'padStart', 'padEnd', 'localeCompare', 'concat',
    ];

    function unwrapPathArg(value) {
        if (value && typeof value === 'object' && typeof value.path === 'string') {
            return value.path;
        }
        return value;
    }

    function decorateFileEntry(item) {
        const entry = {
            path: String(item && item.path != null ? item.path : ''),
            size: Number(item && item.size) || 0,
        };
        const descriptors = {
            toString: { value() { return this.path; }, enumerable: false, configurable: true },
            valueOf: { value() { return this.path; }, enumerable: false, configurable: true },
            [Symbol.toPrimitive]: { value() { return this.path; }, enumerable: false, configurable: true },
        };
        for (const method of FILE_ENTRY_STRING_METHODS) {
            if (typeof String.prototype[method] === 'function') {
                descriptors[method] = {
                    value(...args) { return String.prototype[method].apply(this.path, args); },
                    enumerable: false,
                    configurable: true,
                };
            }
        }
        return Object.defineProperties(entry, descriptors);
    }

    function toPosixRel(value) {
        const unwrapped = unwrapPathArg(value);
        return String(unwrapped == null ? '' : unwrapped)
            .split('\\').join('/')
            .replace(/^(\.\/)+/, '');
    }

    // 带 path 的返回条目（q.files / q.symbols / q.search 命中、图边）在原型上挂字符串方法转发到 path。
    // 方法不可枚举：JSON.stringify、Object.keys、展开的结果与原来完全一致；
    // 误把条目当路径字符串用（x.endsWith、模板字符串拼接）或直接传给 q.read / q.outline / g.depsOf 时自动落到 x.path。
    const pathRecordProto = Object.create(Object.prototype);
    {
        const forward = (method) => function (...args) { return method.apply(this.path, args); };
        for (const name of [
            'endsWith', 'startsWith', 'includes', 'indexOf', 'lastIndexOf', 'match', 'matchAll',
            'search', 'replace', 'replaceAll', 'split', 'slice', 'substring', 'toLowerCase',
            'toUpperCase', 'trim', 'trimStart', 'trimEnd', 'padStart', 'padEnd', 'concat',
            'repeat', 'at', 'charAt', 'localeCompare', 'charCodeAt', 'codePointAt',
            'substr', 'normalize', 'toLocaleLowerCase', 'toLocaleUpperCase',
            'trimLeft', 'trimRight', 'isWellFormed', 'toWellFormed',
        ]) {
            const method = String.prototype[name];
            if (typeof method !== 'function') continue;
            Object.defineProperty(pathRecordProto, name, {
                value: forward(method), enumerable: false, writable: true, configurable: true,
            });
        }
        for (const name of ['toString', 'valueOf']) {
            Object.defineProperty(pathRecordProto, name, {
                value: function () { return String(this.path); },
                enumerable: false, writable: true, configurable: true,
            });
        }
    }

    Object.defineProperties(pathRecordProto, {
        length: { get() { return this.path.length; } },
        [Symbol.iterator]: { value() { return this.path[Symbol.iterator](); } },
    });
    Object.freeze(pathRecordProto);

    function isPathRecordLike(item) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.path !== 'string') return false;
        const proto = Object.getPrototypeOf(item);
        return proto === Object.prototype || proto === pathRecordProto;
    }

    function asPathRecords(list) {
        if (!Array.isArray(list)) return list;
        for (const item of list) {
            if (isPathRecordLike(item) && Object.getPrototypeOf(item) === Object.prototype) {
                Object.setPrototypeOf(item, pathRecordProto);
            }
        }
        return list;
    }

    /** 路径条目解包成路径字符串；带 startLine/endLine 的符号条目可按行段读取。 */
    function toPathTarget(target, { lines = false } = {}) {
        if (typeof target === 'string' || !isPathRecordLike(target)) return target;
        const { startLine, endLine } = target;
        if (lines && Number.isInteger(startLine) && startLine >= 1 && Number.isInteger(endLine) && endLine >= startLine) {
            return `${target.path}:${startLine}-${endLine}`;
        }
        return target.path;
    }

    function invokeHost(op, args) {
        return new Promise((resolve, reject) => {
            let serialized;
            try {
                serialized = JSON.stringify(args);
            } catch (error) {
                reject(new Error('Invalid arguments to q.' + op + ': ' + String(error && error.message || error)));
                return;
            }
            bridge(
                op,
                serialized,
                (jsonText) => {
                    try {
                        resolve(JSON.parse(typeof jsonText === 'string' ? jsonText : 'null'));
                    } catch {
                        reject(new Error('Failed to decode response from q.' + op));
                    }
                },
                (errorMessage) => {
                    reject(new Error(String(errorMessage || ('q.' + op + ' failed'))));
                },
            );
        });
    }

    function makeGraphHandle(snapshot) {
        const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
        const filesList = Array.isArray(snap.files) ? snap.files : [];
        const depsMap = snap.deps && typeof snap.deps === 'object' ? snap.deps : {};
        const rdepsMap = snap.rdeps && typeof snap.rdeps === 'object' ? snap.rdeps : {};
        const ipcList = Array.isArray(snap.ipc) ? snap.ipc : [];
        const truncated = Boolean(snap.truncated);
        const stats = snap.stats && typeof snap.stats === 'object'
            ? { ...snap.stats }
            : { scanned: filesList.length, withFacts: filesList.length, truncated };

        const handle = {
            depsOf(targetPath) {
                const key = toPosixRel(toPathTarget(targetPath));
                const list = Object.prototype.hasOwnProperty.call(depsMap, key) ? depsMap[key] : [];
                if (!Array.isArray(list)) return [];
                return asPathRecords(list.map((edge) => ({
                    path: toPosixRel(edge && edge.path),
                    line: Number(edge && edge.line) || 0,
                    kind: String(edge && edge.kind || ''),
                })));
            },
            rdepsOf(targetPath) {
                const key = toPosixRel(toPathTarget(targetPath));
                const list = Object.prototype.hasOwnProperty.call(rdepsMap, key) ? rdepsMap[key] : [];
                if (!Array.isArray(list)) return [];
                return asPathRecords(list.map((edge) => ({
                    path: toPosixRel(edge && edge.path),
                    line: Number(edge && edge.line) || 0,
                    kind: String(edge && edge.kind || ''),
                })));
            },
            files() {
                return filesList.map(toPosixRel);
            },
            ipc() {
                return asPathRecords(ipcList.map((item) => {
                    const source = item && typeof item === 'object' ? item : {};
                    return {
                        channel: String(source.channel || ''),
                        direction: String(source.direction || ''),
                        side: String(source.side || ''),
                        method: String(source.method || ''),
                        path: toPosixRel(source.path),
                        line: Number(source.line) || 0,
                    };
                }));
            },
            edges() {
                const list = [];
                for (const from of Object.keys(depsMap)) {
                    const out = depsMap[from];
                    if (!Array.isArray(out)) continue;
                    for (const edge of out) {
                        list.push({
                            from: toPosixRel(from),
                            to: toPosixRel(edge && edge.path),
                            line: Number(edge && edge.line) || 0,
                            kind: String(edge && edge.kind || ''),
                        });
                    }
                }
                return list;
            },
            summary() {
                const dirCounts = new Map();
                for (const rel of filesList) {
                    const clean = toPosixRel(rel);
                    const slash = clean.indexOf('/');
                    const dir = slash === -1 ? '.' : clean.slice(0, slash);
                    dirCounts.set(dir, (dirCounts.get(dir) || 0) + 1);
                }
                let edgesCount = 0;
                for (const from of Object.keys(depsMap)) {
                    if (Array.isArray(depsMap[from])) edgesCount += depsMap[from].length;
                }
                const topDirs = [...dirCounts.entries()]
                    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                    .slice(0, 12)
                    .map(([dir, count]) => ({ dir, count }));
                return {
                    filesCount: filesList.length,
                    edgesCount,
                    topDirs,
                    truncated,
                    stats,
                };
            },
            toJSON() {
                return {
                    summary: handle.summary(),
                    files: handle.files(),
                    deps: depsMap,
                    rdeps: rdepsMap,
                    truncated,
                    stats,
                };
            },
        };
        Object.defineProperty(handle, 'truncated', { value: truncated, enumerable: true });
        Object.defineProperty(handle, 'stats', { value: Object.freeze(stats), enumerable: true });
        return Object.freeze(handle);
    }

    const QUERY_HELP = Object.freeze({
        primitives: {
            files: 'await q.files(glob?, { limit?, groupByDir? }) -> 文件列表或按目录聚合摘要',
            search: 'await q.search(pattern, { glob?, isRegex?, caseSensitive?, maxResults?, contextLines?, maxBytes?, timeoutMs?, withMeta? }) -> 命中数组或 { hits, partial, scannedFiles, candidateFiles, totalFiles, budgetReason }',
            read: 'await q.read("path" | "path:10-40" | "path:head:30" | "path:tail:30" | "path#Symbol") -> 文本内容',
            outline: 'await q.outline("path") -> AST 符号列表',
            symbols: 'await q.symbols({ name?, kind?, glob?, exact?, limit? }) -> 跨仓 AST 符号命中',
            refs: 'await q.refs(name, { path?, glob?, includeTests?, limit?, maxPerFile? }) -> 声明与引用分层',
            graph: 'await q.graph(glob? | { glob?, includeExternal? }) -> 句柄（depsOf/rdepsOf/files/edges/summary/ipc，直接 return 可序列化）',
            history: 'await q.history({ path?, query?, actor?, todo?, op?, batch?, limit? }) -> 工程提交历史（需传 projectId）',
            diff: 'await q.diff({ node? | batch? }) -> 工程节点 diff（需传 projectId）',
        },
        examples: [
            'const dirs = await q.files("*", { groupByDir: true }); return dirs;',
            'const g = await q.graph({ glob: "*.js", includeExternal: true }); return { summary: g.summary(), rdeps: g.rdepsOf("modules/messageProcessor.js") };',
        ],
    });

    const q = Object.freeze({
        help() {
            return QUERY_HELP;
        },
        async refs(name, opts) {
            const result = await invokeHost('refs', opts === undefined ? [name] : [name, opts]);
            for (const key of ['declarations', 'usages', 'folded']) asPathRecords(result[key]);
            return result;
        },
        async history(opts) {
            return asPathRecords(await invokeHost('history', opts === undefined ? [] : [opts]));
        },
        async diff(target) {
            if (isPathRecordLike(target) && typeof target.node === 'string') target = { node: target.node };
            const result = await invokeHost('diff', target === undefined ? [] : [target]);
            if (Array.isArray(result)) return asPathRecords(result);
            asPathRecords(result.files);
            return result;
        },
        async files(glob, opts) {
            const args = opts !== undefined ? [glob, opts] : (glob === undefined ? [] : [glob]);
            const result = await invokeHost('files', args);
            if (Array.isArray(result) && result.length > 0 && typeof result[0]?.path === 'string') {
                return asPathRecords(result);
            }
            return result;
        },
        async outline(targetPath) {
            return await invokeHost('outline', [toPathTarget(targetPath)]);
        },
        async symbols(opts) {
            return asPathRecords(await invokeHost('symbols', opts === undefined ? [] : [opts]));
        },
        async graph(options) {
            let payload;
            if (typeof options === 'string') {
                payload = options;
            } else if (options !== undefined && options !== null) {
                if (typeof options !== 'object' || Array.isArray(options)) {
                    throw new Error('q.graph: expected a glob string or { glob?, includeExternal? }');
                }
                if (options.glob !== undefined && options.glob !== null && typeof options.glob !== 'string') {
                    throw new Error('q.graph: glob must be a string');
                }
                payload = {
                    ...(options.glob !== undefined ? { glob: options.glob } : {}),
                    ...(options.includeExternal !== undefined ? { includeExternal: Boolean(options.includeExternal) } : {}),
                };
            }
            const args = payload === undefined ? [] : [payload];
            return makeGraphHandle(await invokeHost('graph', args));
        },
        async read(target) {
            return await invokeHost('read', [toPathTarget(target, { lines: true })]);
        },
        async search(pattern, opts) {
            const result = await invokeHost('search', opts === undefined ? [pattern] : [pattern, opts]);
            if (result && !Array.isArray(result) && Array.isArray(result.hits)) {
                asPathRecords(result.hits);
                return result;
            }
            return asPathRecords(result);
        },
    });

    return {
        compile(userCode) {
            return new AsyncFunction('q', String(userCode));
        },
        run(fn, finish) {
            let done = false;
            const complete = (ok, payload) => {
                if (done) return;
                done = true;
                try {
                    finish(Boolean(ok), typeof payload === 'string' ? payload : String(payload));
                } catch {
                    // The host may have gone away; the worker exit path reports it.
                }
            };
            Promise.resolve().then(() => fn(q)).then(
                (rawResult) => {
                    let jsonText;
                    try {
                        jsonText = JSON.stringify(rawResult === undefined ? null : rawResult);
                    } catch (error) {
                        complete(false, 'QUERY_SERIALIZE_ERROR: ' + String(error && error.message || error));
                        return;
                    }
                    complete(true, typeof jsonText === 'string' ? jsonText : 'null');
                },
                (error) => {
                    const name = String(error && error.name || 'Error');
                    const message = String(error && error.message || error);
                    const stack = String(error && error.stack || '');
                    complete(false, stack && !stack.startsWith(name + ': ' + message)
                        ? name + ': ' + message + '\n' + stack
                        : name + ': ' + message);
                },
            );
        },
    };
}

function buildVmRunner() {
    const sandbox = Object.create(null);
    const context = vm.createContext(sandbox, {
        name: 'projectforge-query-worker',
        codeGeneration: { strings: true, wasm: false },
    });

    sandbox.__bridge = (op, argsJson, onResolve, onReject) => {
        if (typeof op !== 'string') {
            try { onReject('QUERY_RPC_FORBIDDEN: invalid primitive op'); } catch { /* disposed */ }
            return;
        }
        callHostRpc(op, argsJson).then(
            (jsonPayload) => {
                try { onResolve(typeof jsonPayload === 'string' ? jsonPayload : 'null'); } catch { /* disposed */ }
            },
            (error) => {
                const message = error && error.message ? error.message : String(error);
                try { onReject(truncateUtf8(message, ERROR_BYTES)); } catch { /* disposed */ }
            },
        );
    };

    const source = '(' + vmBootstrap.toString() + ')()';
    const script = new vm.Script(source, { filename: 'projectforge-query-bootstrap.vm.js' });
    const api = script.runInContext(context, { timeout: 2000 });
    return {
        compile(userCode) {
            return api.compile(userCode);
        },
        run(fn) {
            return new Promise((resolve, reject) => {
                let done = false;
                try {
                    api.run(fn, (ok, payload) => {
                        if (done) return;
                        done = true;
                        if (ok) {
                            resolve(typeof payload === 'string' ? payload : 'null');
                            return;
                        }
                        const text = typeof payload === 'string' ? payload : String(payload);
                        reject(new Error(text.replace(/^Error:\s*/, '')));
                    });
                } catch (error) {
                    if (!done) {
                        done = true;
                        reject(error);
                    }
                }
            });
        },
    };
}

let settled = false;
let running = false;
let maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES;
let nextRpcId = 1;
const pendingRpcs = new Map();

function safeSend(message) {
    try {
        if (typeof process.send === 'function' && process.connected) {
            process.send(message);
            return true;
        }
    } catch {
        // Parent may have disconnected; the parent reports the missing result.
    }
    return false;
}

function rejectPendingRpcs(reason) {
    for (const [, pending] of pendingRpcs) pending.reject(new Error(reason));
    pendingRpcs.clear();
}

function settleOk(jsonText) {
    if (settled) return;
    settled = true;
    rejectPendingRpcs('QUERY_ABORTED: worker settled');
    safeSend({ type: 'result', ok: true, json: typeof jsonText === 'string' ? jsonText : 'null' });
    setImmediate(() => process.exit(0));
}

function settleError(code, message) {
    if (settled) return;
    settled = true;
    rejectPendingRpcs('QUERY_ABORTED: worker settled');
    const text = String(message == null ? '' : message).replace(/^(?:Error:\s*)+/, '');
    safeSend({
        type: 'result',
        ok: false,
        code: String(code || 'QUERY_EXEC_ERROR'),
        message: truncateUtf8(text || 'Unknown query error', ERROR_BYTES),
    });
    setImmediate(() => process.exit(0));
}

function callHostRpc(op, argsJson) {
    return new Promise((resolve, reject) => {
        if (settled) {
            reject(new Error('QUERY_ABORTED: query already terminated'));
            return;
        }
        const id = nextRpcId++;
        pendingRpcs.set(id, { resolve, reject });
        const sent = safeSend({
            type: 'rpc',
            id,
            op,
            argsJson: typeof argsJson === 'string' ? argsJson : '[]',
        });
        if (!sent) {
            pendingRpcs.delete(id);
            reject(new Error('QUERY_IPC_ERROR: worker IPC channel is closed'));
        }
    });
}

function formatError(error) {
    const name = String(error && error.name || 'Error');
    const message = String(error && error.message || error);
    const stack = String(error && error.stack || '');
    return stack && !stack.startsWith(name + ': ' + message)
        ? name + ': ' + message + '\n' + stack
        : name + ': ' + message;
}

async function handleMessage(message) {
    if (!message || typeof message !== 'object') return;

    if (message.type === 'rpc_res') {
        const pending = pendingRpcs.get(message.id);
        if (!pending) return;
        pendingRpcs.delete(message.id);
        if (message.ok) pending.resolve(typeof message.json === 'string' ? message.json : 'null');
        else pending.reject(new Error(String(message.message || 'QUERY_RPC_ERROR: primitive call failed')));
        return;
    }

    if (message.type !== 'exec' || running || settled) return;
    running = true;

    maxOutputBytes = positiveInt(message.maxOutputBytes, DEFAULT_MAX_OUTPUT_BYTES, 1);

    if (typeof message.code !== 'string' || !message.code.trim()) {
        settleError('QUERY_INVALID_ARGUMENTS', 'code must be a non-empty string');
        return;
    }

    let runner;
    try {
        runner = buildVmRunner();
    } catch (error) {
        settleError('QUERY_BOOTSTRAP_ERROR', formatError(error));
        return;
    }

    let fn;
    try {
        fn = runner.compile(message.code);
    } catch (error) {
        settleError('QUERY_SYNTAX_ERROR', formatError(error));
        return;
    }

    try {
        const jsonText = await runner.run(fn);
        if (settled) return;
        const soft = softTruncateJson(jsonText, maxOutputBytes);
        settleOk(soft.json);
    } catch (error) {
        const rawMessage = formatError(error);
        const codeMatch = /(?:^|\n)(?:Error:\s*)*(QUERY_[A-Z0-9_]+):\s*/.exec(rawMessage);
        if (codeMatch) settleError(codeMatch[1], rawMessage);
        else if (/Converting circular structure to JSON|Do not know how to serialize|Invalid string length/i.test(rawMessage)) {
            settleError('QUERY_SERIALIZE_ERROR', rawMessage);
        } else {
            settleError('QUERY_EXEC_ERROR', rawMessage);
        }
    }
}

function main() {
    process.on('disconnect', () => process.exit(0));
    process.on('unhandledRejection', (reason) => {
        const message = reason && reason.message ? reason.message : String(reason);
        if (!settled) settleError('QUERY_UNHANDLED_REJECTION', 'Unhandled promise rejection in query: ' + message);
        // After a successful result, orphan rejections are swallowed inside
        // this short-lived process only; they must never reach the host.
    });
    process.on('uncaughtException', (error) => {
        if (!settled) settleError('QUERY_UNCAUGHT_EXCEPTION', formatError(error));
        else process.exit(1);
    });
    process.on('message', (message) => {
        Promise.resolve(handleMessage(message)).catch((error) => {
            if (!settled) settleError('QUERY_WORKER_ERROR', formatError(error));
        });
    });
}

if (require.main === module) main();

module.exports = {
    softTruncateJson,
    truncateUtf8,
    formatError,
    DEFAULT_MAX_OUTPUT_BYTES,
    DEFAULT_MAX_PRIMITIVE_STEPS,
    ERROR_BYTES,
    TRUNCATION_HINT,
};
