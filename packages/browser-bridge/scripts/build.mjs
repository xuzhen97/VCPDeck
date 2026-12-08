import {
	copyFileSync,
	createWriteStream,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { ZipArchive } from "archiver";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const distDir = join(pkgRoot, "dist");
const unpackedDir = join(distDir, "unpacked");
const iconsDir = join(unpackedDir, "icons");

/** CRC32 校验表（纯标准库生成标准 PNG 图标）。 */
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	}
	return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
	const typeBuf = Buffer.from(type, "ascii");
	const lenBuf = Buffer.alloc(4);
	lenBuf.writeUInt32BE(data.length, 0);
	const crcInput = Buffer.concat([typeBuf, data]);
	const crcBuf = Buffer.alloc(4);
	crcBuf.writeUInt32BE(crc32(crcInput), 0);
	return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/** 绘制深空底 + 薄荷绿 V 字徽标的透明圆角 PNG。 */
function renderBrandPng(size) {
	const raw = Buffer.alloc((size * 4 + 1) * size);
	const r = size * 0.22;
	const cx = (size - 1) / 2;
	const cy = (size - 1) / 2;

	for (let y = 0; y < size; y++) {
		const rowOffset = y * (size * 4 + 1);
		raw[rowOffset] = 0; // filter=None
		for (let x = 0; x < size; x++) {
			const dx = Math.max(0, Math.abs(x - cx) - (size / 2 - r));
			const dy = Math.max(0, Math.abs(y - cy) - (size / 2 - r));
			const dist = Math.hypot(dx, dy);
			const px = rowOffset + 1 + x * 4;
			if (dist > r + 0.5) {
				raw[px] = 0;
				raw[px + 1] = 0;
				raw[px + 2] = 0;
				raw[px + 3] = 0;
				continue;
			}

			// 归一化坐标 [0, 1]
			const nx = (x + 0.5) / size;
			const ny = (y + 0.5) / size;
			const border = dist > r - Math.max(1.2, size * 0.05);

			// 粗 V 形几何判断（左臂从 (0.24,0.28) 到 (0.50,0.74)，右臂到 (0.76,0.28)）
			const strokeW = Math.max(0.085, 1.35 / size);
			const inVRange = ny >= 0.25 && ny <= 0.76;
			const t = (ny - 0.28) / (0.74 - 0.28);
			const leftX = 0.26 + t * 0.24;
			const rightX = 0.74 - t * 0.24;
			const isV =
				inVRange &&
				(Math.abs(nx - leftX) <= strokeW || Math.abs(nx - rightX) <= strokeW);

			if (isV) {
				// 薄荷绿 #7EE7C4
				raw[px] = 0x7e;
				raw[px + 1] = 0xe7;
				raw[px + 2] = 0xc4;
				raw[px + 3] = 0xff;
			} else if (border) {
				// 边框微光
				raw[px] = 0x45;
				raw[px + 1] = 0xb8;
				raw[px + 2] = 0x94;
				raw[px + 3] = 0xff;
			} else {
				// 深青炭底 #121A18
				raw[px] = 0x12;
				raw[px + 1] = 0x1a;
				raw[px + 2] = 0x18;
				raw[px + 3] = 0xff;
			}
		}
	}

	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;

	const idat = deflateSync(raw, { level: 9 });
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pngChunk("IHDR", ihdr),
		pngChunk("IDAT", idat),
		pngChunk("IEND", Buffer.alloc(0)),
	]);
}

async function zipDirectory(sourceDir, outZipPath) {
	await new Promise((resolvePromise, rejectPromise) => {
		const output = createWriteStream(outZipPath);
		const archive = new ZipArchive({ zlib: { level: 9 } });
		output.on("close", resolvePromise);
		output.on("error", rejectPromise);
		archive.on("error", rejectPromise);
		archive.pipe(output);
		archive.directory(sourceDir, false);
		void archive.finalize();
	});
}

async function main() {
	rmSync(unpackedDir, { recursive: true, force: true });
	mkdirSync(iconsDir, { recursive: true });

	const common = {
		bundle: true,
		platform: "browser",
		target: ["chrome114"],
		sourcemap: false,
		minify: true,
		logLevel: "info",
	};

	await Promise.all([
		esbuild.build({
			...common,
			entryPoints: [join(pkgRoot, "src/background/index.ts")],
			format: "esm",
			outfile: join(unpackedDir, "background.js"),
		}),
		esbuild.build({
			...common,
			entryPoints: [join(pkgRoot, "src/content/index.ts")],
			format: "iife",
			outfile: join(unpackedDir, "content.js"),
		}),
		esbuild.build({
			...common,
			entryPoints: [join(pkgRoot, "src/popup/index.ts")],
			format: "iife",
			outfile: join(unpackedDir, "popup.js"),
		}),
	]);

	// 生成品牌图标
	for (const size of [16, 48, 128]) {
		writeFileSync(join(iconsDir, `icon-${size}.png`), renderBrandPng(size));
	}

	// 复制 Popup 静态资产
	copyFileSync(
		join(pkgRoot, "static/popup.html"),
		join(unpackedDir, "popup.html"),
	);
	copyFileSync(
		join(pkgRoot, "static/popup.css"),
		join(unpackedDir, "popup.css"),
	);

	// 写入同步版本号后的 manifest.json
	const pkgJson = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8"));
	const manifest = JSON.parse(
		readFileSync(join(pkgRoot, "static/manifest.template.json"), "utf8"),
	);
	manifest.version = pkgJson.version;
	writeFileSync(
		join(unpackedDir, "manifest.json"),
		`${JSON.stringify(manifest, null, 2)}\n`,
		"utf8",
	);

	const zipPath = join(distDir, "vcpdeck-browser-bridge.zip");
	rmSync(zipPath, { force: true });
	await zipDirectory(unpackedDir, zipPath);
	console.log(`[browser-bridge] Built unpacked -> ${unpackedDir}`);
	console.log(`[browser-bridge] Packaged zip  -> ${zipPath}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
