import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "./cursor";

describe("api-keys cursor", () => {
	it("round-trips a cursor", () => {
		const cursor = {
			createdAt: new Date("2026-06-18T12:00:00.000Z"),
			id: "018f8c2a-0000-7000-8000-000000000000",
		};

		expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
	});

	it("returns null for undefined input", () => {
		expect(decodeCursor(undefined)).toBeNull();
	});

	it("returns null for malformed input", () => {
		expect(decodeCursor("not-valid-base64-json")).toBeNull();
	});
});
