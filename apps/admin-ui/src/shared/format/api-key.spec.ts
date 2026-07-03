import { describe, expect, it } from "vitest";
import { formatApiKey } from "./api-key";

describe("formatApiKey", () => {
	it("renders the prefix with the last 4 characters", () => {
		expect(formatApiKey("aZ2x")).toBe("rb_…aZ2x");
	});
});
