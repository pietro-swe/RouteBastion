import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "./cursor";

describe("cursor codec", () => {
	it("round-trips a cursor", () => {
		const cursor = {
			createdAt: new Date("2026-06-15T12:00:00.000Z"),
			id: "018f8c2a-0000-7000-8000-000000000000",
		};
		const decoded = decodeCursor(encodeCursor(cursor));
		expect(decoded).not.toBeNull();
		expect(decoded?.id).toBe(cursor.id);
		expect(decoded?.createdAt.toISOString()).toBe(
			cursor.createdAt.toISOString(),
		);
	});

	it("returns null for a garbage string", () => {
		expect(decodeCursor("garbage")).toBeNull();
	});

	it("returns null for malformed base64", () => {
		expect(decodeCursor("!!!not-base64-json!!!")).toBeNull();
	});

	it("returns null for valid base64 with the wrong JSON shape", () => {
		const wrongShape = Buffer.from(
			JSON.stringify({ foo: "bar" }),
			"utf8",
		).toString("base64url");
		expect(decodeCursor(wrongShape)).toBeNull();
	});
});
