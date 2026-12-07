'use strict';
// 精简版工作区扫描器：剥离 Electron/全局索引守护状态，仅保留默认忽略集与 scanWorkspace。

const fsp = require('node:fs/promises');
const path = require('node:path');
const createIgnore = require('../vendor/ignore/index.js');

const DEFAULT_IGNORED_DIRS = new Set([
    '.git', '.svn', '.hg',
    'node_modules', 'bower_components', 'jspm_packages', '.pnpm-store', '.yarn',
    '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nox', '.hypothesis', '.ipynb_checkpoints',
    '.venv', 'venv', 'env', '.env', 'virtualenv', '.conda',
    '.next', '.nuxt', '.svelte-kit', '.angular', '.parcel-cache', '.turbo', '.vercel', '.cache', '.gradle',
    'dist', 'build', 'out', 'target', 'coverage', '.nyc_output',
    '.idea', '.vs', '.vscode-test',
    'assets', 'asset', 'appdata',
    'artifacts', 'artifact', 'vendor',
    'release', 'releases', 'temp', 'tmp',
]);
const DEFAULT_IGNORED_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const DEFAULT_IGNORED_FILE_EXTENSIONS = new Set(['.pyc', '.pyo', '.class', '.o', '.obj']);

const MAX_FILES_PER_WORKSPACE = 50000;
const WORK_SLICE_SIZE = 256;
const yieldToEventLoop = () => new Promise(resolve => setImmediate(resolve));

function isDefaultIgnoredDir(name) {
    const lower = String(name).toLowerCase();
    return DEFAULT_IGNORED_DIRS.has(lower) || lower.endsWith('.egg-info');
}

function isDefaultIgnoredFile(name) {
    const lower = String(name).toLowerCase();
    return DEFAULT_IGNORED_FILES.has(lower) || DEFAULT_IGNORED_FILE_EXTENSIONS.has(path.extname(lower));
}

function ancestorDirs(relPath) {
    const parts = relPath.split('/');
    const dirs = [''];
    for (let i = 1; i < parts.length; i += 1) dirs.push(parts.slice(0, i).join('/'));
    return dirs;
}

function matchesGitignore(ignoreByDir, relPath, isDirectory) {
    if (!ignoreByDir || ignoreByDir.size === 0) return false;
    for (const base of ancestorDirs(relPath)) {
        const matcher = ignoreByDir.get(base);
        if (!matcher) continue;
        const sub = base ? relPath.slice(base.length + 1) : relPath;
        if (!sub) continue;
        try {
            if (matcher.ignores(isDirectory ? `${sub}/` : sub)) return true;
        } catch {
            // 非法规则跳过
        }
    }
    return false;
}

function makeEntry(relPath) {
    const name = relPath.slice(relPath.lastIndexOf('/') + 1);
    return {
        name,
        relPath,
        lowerName: name.toLowerCase(),
        lowerRel: relPath.toLowerCase(),
        depth: relPath.split('/').length,
    };
}

async function scanWorkspace(root, { maxFiles = MAX_FILES_PER_WORKSPACE, shouldStop = () => false } = {}) {
    const files = new Map();
    const ignoreByDir = new Map();
    let truncated = false;
    const stack = [''];
    let processed = 0;

    while (stack.length > 0 && !truncated) {
        if (shouldStop()) return null;
        const relDir = stack.pop();
        const absDir = relDir ? path.join(root, ...relDir.split('/')) : root;
        let entries;
        try {
            entries = await fsp.readdir(absDir, { withFileTypes: true });
        } catch {
            continue;
        }

        if (shouldStop()) return null;
        if (relDir && entries.some(entry => entry.isFile() && entry.name === 'pyvenv.cfg')) continue;

        if (entries.some(entry => entry.isFile() && entry.name === '.gitignore')) {
            try {
                const rules = await fsp.readFile(path.join(absDir, '.gitignore'), 'utf8');
                ignoreByDir.set(relDir, createIgnore().add(rules));
            } catch {
                // 忽略不可读 .gitignore
            }
        }

        for (const entry of entries) {
            if (++processed % WORK_SLICE_SIZE === 0) {
                await yieldToEventLoop();
                if (shouldStop()) return null;
            }
            if (entry.isSymbolicLink()) continue;
            const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
                if (isDefaultIgnoredDir(entry.name)) continue;
                if (matchesGitignore(ignoreByDir, relPath, true)) continue;
                stack.push(relPath);
            } else if (entry.isFile()) {
                if (isDefaultIgnoredFile(entry.name)) continue;
                if (matchesGitignore(ignoreByDir, relPath, false)) continue;
                if (files.size >= maxFiles) {
                    truncated = true;
                    break;
                }
                files.set(relPath, makeEntry(relPath));
            }
        }
    }

    return { files, ignoreByDir, truncated };
}

module.exports = {
    DEFAULT_IGNORED_DIRS,
    scanWorkspace,
};
