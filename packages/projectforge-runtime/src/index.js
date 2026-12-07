'use strict';

const fs = require('node:fs');
const service = require('./engine/ProjectForgeService');
const { resolveDefaultBinaryPath, binaryStampOf } = require('./engine/indexerClient');

/**
 * 探测本地原生 `projectforge_indexer` 二进制是否存在。
 * 不拉起子进程，供 Client 上线注册阶段快速汇报能力。
 */
function probeBinary(customBinaryPath) {
    const binaryPath = customBinaryPath || resolveDefaultBinaryPath();
    try {
        const stat = fs.statSync(binaryPath);
        return {
            binaryFound: stat.isFile(),
            binaryPath,
        };
    } catch {
        return {
            binaryFound: false,
            binaryPath,
        };
    }
}

module.exports = {
    initialize: service.initialize,
    ensureRuntime: service.ensureRuntime,
    processToolCall: service.processToolCall,
    cleanup: service.cleanup,
    gui: service.gui,
    events: service.events,
    resolveDefaultBinaryPath,
    binaryStampOf,
    probeBinary,
};
