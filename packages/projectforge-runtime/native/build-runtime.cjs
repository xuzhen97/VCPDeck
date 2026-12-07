'use strict';
// 构建 ProjectForge AST 索引与存储 service 二进制，部署到：
// packages/projectforge-runtime/bin/<platform>-<arch>/projectforge_indexer(.exe)

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const SUPPORTED_PLATFORMS = new Set(['win32', 'darwin', 'linux']);
const SUPPORTED_ARCHITECTURES = new Set(['x64', 'arm64']);

function fail(message) {
    console.error(`[PF-Indexer build] ${message}`);
    process.exit(1);
}

function resolveRuntimeTarget(platform = process.platform, architecture = process.arch) {
    if (!SUPPORTED_PLATFORMS.has(platform)) {
        throw new Error(`Unsupported platform '${platform}'. Expected win32, darwin, or linux.`);
    }
    if (!SUPPORTED_ARCHITECTURES.has(architecture)) {
        throw new Error(`Unsupported architecture '${architecture}'. Expected x64 or arm64.`);
    }
    return {
        platform,
        architecture,
        runtimeDirectoryName: `${platform}-${architecture}`,
        executableName: platform === 'win32' ? 'projectforge_indexer.exe' : 'projectforge_indexer',
    };
}

function buildAndDeploy() {
    let target;
    try {
        target = resolveRuntimeTarget();
    } catch (error) {
        fail(error.message);
    }

    const rustRoot = __dirname;
    const pkgRoot = path.resolve(rustRoot, '..');
    const manifestPath = path.join(rustRoot, 'Cargo.toml');

    console.log(`[PF-Indexer build] Building native ${target.runtimeDirectoryName} release binary...`);
    const cargo = spawnSync('cargo', ['build', '--release', '--locked', '--manifest-path', manifestPath], {
        cwd: rustRoot,
        env: process.env,
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
    if (cargo.error) fail(`Unable to launch Cargo: ${cargo.error.message}`);
    if (cargo.status !== 0) fail(`Cargo exited with status ${cargo.status}.`);

    const sourcePath = path.join(rustRoot, 'target', 'release', target.executableName);
    if (!fs.existsSync(sourcePath)) fail(`Cargo succeeded but the binary was not found at ${sourcePath}.`);

    const destinationDirectory = path.join(
        pkgRoot, 'bin', target.runtimeDirectoryName,
    );
    const destinationPath = path.join(destinationDirectory, target.executableName);
    const temporaryPath = `${destinationPath}.tmp-${process.pid}`;

    fs.mkdirSync(destinationDirectory, { recursive: true });
    try {
        fs.copyFileSync(sourcePath, temporaryPath);
        if (target.platform !== 'win32') fs.chmodSync(temporaryPath, 0o755);
        if (fs.existsSync(destinationPath)) {
            try {
                fs.rmSync(destinationPath, { force: true });
            } catch (error) {
                fail(`无法替换 ${destinationPath}（${error.code || error.message}）。请先停止运行中的 VCPDeck Client 后重试。`);
            }
        }
        fs.renameSync(temporaryPath, destinationPath);
        if (process.argv.includes('--gzip') && target.platform !== 'win32') {
            const gzPath = `${destinationPath}.gz`;
            const gzTemp = `${gzPath}.tmp-${process.pid}`;
            fs.writeFileSync(gzTemp, zlib.gzipSync(fs.readFileSync(destinationPath), { level: 9 }));
            fs.renameSync(gzTemp, gzPath);
            console.log(`[PF-Indexer build] Gzipped runtime deployed to ${gzPath}.`);
        }
    } finally {
        fs.rmSync(temporaryPath, { force: true });
    }

    console.log(`[PF-Indexer build] Runtime binary deployed to ${destinationPath}.`);
    return destinationPath;
}

if (require.main === module) {
    buildAndDeploy();
}

module.exports = {
    SUPPORTED_PLATFORMS,
    SUPPORTED_ARCHITECTURES,
    resolveRuntimeTarget,
    buildAndDeploy,
};
