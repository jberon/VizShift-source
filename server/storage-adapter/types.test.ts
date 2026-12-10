import { describe, it, expect } from "vitest";
import { ObjectNotFoundError } from "./types";

describe("ObjectNotFoundError", () => {
  it("is an Error subclass with the expected name and message", () => {
    const e = new ObjectNotFoundError();
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(ObjectNotFoundError);
    expect(e.name).toBe("ObjectNotFoundError");
    expect(e.message).toBe("Object not found");
  });

  it("survives instanceof checks across constructor identity", () => {
    function thrower() {
      throw new ObjectNotFoundError();
    }
    try {
      thrower();
      expect.fail("expected throw");
    } catch (err) {
      expect(err instanceof ObjectNotFoundError).toBe(true);
      expect(err instanceof Error).toBe(true);
    }
  });
});
