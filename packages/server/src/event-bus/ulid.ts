import { randomBytes } from "node:crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let lastTime = 0;
let lastRandom: Uint8Array<ArrayBufferLike> = new Uint8Array(10);

/**
 * 零依赖单调 ULID 生成器（26 位 Crockford Base32，按毫秒时间字典序递增）。
 * 同一毫秒内自增随机位，保证单进程高频事件严格有序。
 */
export function generateUlid(now = Date.now()): string {
	const time = Math.max(0, Math.floor(now));
	let rand: Uint8Array;
	if (time === lastTime) {
		rand = new Uint8Array(lastRandom);
		for (let i = rand.length - 1; i >= 0; i -= 1) {
			if (rand[i] < 255) {
				rand[i] += 1;
				break;
			}
			rand[i] = 0;
		}
	} else {
		rand = randomBytes(10);
		lastTime = time;
	}
	lastRandom = rand;

	// 48-bit timestamp -> 10 base32 chars
	let t = time;
	const timeChars = new Array<string>(10);
	for (let i = 9; i >= 0; i -= 1) {
		timeChars[i] = CROCKFORD[t % 32];
		t = Math.floor(t / 32);
	}

	// 80-bit random -> 16 base32 chars
	const randChars = new Array<string>(16);
	let bits = 0;
	let value = 0;
	let outIdx = 0;
	for (let i = 0; i < 10; i += 1) {
		value = (value << 8) | rand[i];
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			randChars[outIdx++] = CROCKFORD[(value >>> bits) & 31];
		}
	}

	return timeChars.join("") + randChars.join("");
}
