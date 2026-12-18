import { describe, expect, it } from "vitest";
import { createBitmap, isInk, setInk } from "../shared/bitmap.ts";
import { decodePbm, encodePbm } from "../shared/pbm.ts";

describe("pbm", () => {
	it("writes P1 as rows of digits, and reads it back", () => {
		const bitmap = createBitmap(10, 2);
		setInk(bitmap, 0, 0, true);
		setInk(bitmap, 9, 1, true);
		const text = encodePbm(bitmap);
		expect(text).toBe("P1\n10 2\n1000000000\n0000000001\n");
		expect(decodePbm(new TextEncoder().encode(text))).toEqual(bitmap);
	});

	it("reads P1 with comments and spaces, and P4", () => {
		const p1 = decodePbm(new TextEncoder().encode("P1\n# A dot\n3 1\n0 1 0\n"));
		expect(typeof p1 === "string" ? p1 : [isInk(p1, 0, 0), isInk(p1, 1, 0), isInk(p1, 2, 0)]).toEqual([
			false,
			true,
			false,
		]);
		const p4 = decodePbm(new Uint8Array([...new TextEncoder().encode("P4\n9 1\n"), 0x80, 0x80]));
		expect(typeof p4 === "string" ? p4 : [isInk(p4, 0, 0), isInk(p4, 8, 0), isInk(p4, 1, 0)]).toEqual([
			true,
			true,
			false,
		]);
	});

	it("tells why a file cannot be read", () => {
		const decode = (text: string) => decodePbm(new TextEncoder().encode(text));
		expect(decode("P2\n1 1\n0\n")).toMatch(/not a PBM/);
		expect(decode("P1\n0 1\n")).toMatch(/size/);
		expect(decode("P1\n2 1\n1\n")).toMatch(/fewer pixels/);
		expect(decode("P1\n1 1\n2\n")).toMatch(/not 0 or 1/);
	});
});
