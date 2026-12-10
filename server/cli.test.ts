import { describe, it, expect } from "vitest";
import {
  parseFlags,
  usernameSchema,
  passwordSchema,
  emailSchema,
  roleSchema,
} from "./cli";
import { parseDotenv, mergeEnv } from "./loadEnv";

describe("cli.parseFlags", () => {
  it("parses --key value pairs", () => {
    expect(parseFlags(["--username", "alice", "--email", "a@b.co"])).toEqual({
      username: "alice",
      email: "a@b.co",
    });
  });

  it("treats a flag with no following value as a boolean", () => {
    expect(parseFlags(["--yes"])).toEqual({ yes: true });
  });

  it("treats a flag followed by another flag as a boolean", () => {
    expect(parseFlags(["--yes", "--username", "bob"])).toEqual({
      yes: true,
      username: "bob",
    });
  });

  it("ignores positional args that are not flags", () => {
    expect(parseFlags(["create-admin", "--role", "admin"])).toEqual({
      role: "admin",
    });
  });

  it("returns an empty object for no args", () => {
    expect(parseFlags([])).toEqual({});
  });
});

describe("cli validation schemas (mirror registerSchema)", () => {
  it("accepts valid usernames", () => {
    for (const u of ["abc", "alice.smith", "user_1", "a-b.c_D", "x".repeat(50)]) {
      expect(usernameSchema.safeParse(u).success).toBe(true);
    }
  });

  it("rejects bad usernames", () => {
    for (const u of ["ab", "x".repeat(51), "has space", "has@symbol", "drop;table"]) {
      expect(usernameSchema.safeParse(u).success).toBe(false);
    }
  });

  it("enforces password length bounds", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("12345678").success).toBe(true);
    expect(passwordSchema.safeParse("x".repeat(128)).success).toBe(true);
    expect(passwordSchema.safeParse("x".repeat(129)).success).toBe(false);
  });

  it("validates optional email", () => {
    expect(emailSchema.safeParse("a@b.co").success).toBe(true);
    expect(emailSchema.safeParse("not-an-email").success).toBe(false);
  });

  it("restricts role to the three known values, defaulting to admin elsewhere", () => {
    expect(roleSchema.safeParse("admin").success).toBe(true);
    expect(roleSchema.safeParse("analyst").success).toBe(true);
    expect(roleSchema.safeParse("viewer").success).toBe(true);
    expect(roleSchema.safeParse("superuser").success).toBe(false);
  });
});

describe("loadEnv.parseDotenv", () => {
  it("parses simple KEY=VALUE lines", () => {
    expect(parseDotenv("SESSION_SECRET=abc123\nNODE_ENV=development")).toEqual({
      SESSION_SECRET: "abc123",
      NODE_ENV: "development",
    });
  });

  it("keeps ADO connection strings (with = and ;) intact by splitting on first =", () => {
    const cs =
      "Server=localhost,1433;Database=vizshift;User Id=sa;Password=p@ss=w0rd;Encrypt=true";
    const parsed = parseDotenv(`MSSQL_CONNECTION_STRING=${cs}`);
    expect(parsed.MSSQL_CONNECTION_STRING).toBe(cs);
  });

  it("skips comments and blank lines", () => {
    expect(parseDotenv("# a comment\n\nFOO=bar\n   \n# another")).toEqual({
      FOO: "bar",
    });
  });

  it("strips an optional export prefix", () => {
    expect(parseDotenv("export FOO=bar")).toEqual({ FOO: "bar" });
  });

  it("strips matching surrounding quotes", () => {
    expect(parseDotenv(`A="quoted"\nB='single'\nC=plain`)).toEqual({
      A: "quoted",
      B: "single",
      C: "plain",
    });
  });

  it("ignores malformed keys and lines without =", () => {
    expect(parseDotenv("123BAD=x\nhas space=y\nnoequalssign\n=novalue")).toEqual(
      {},
    );
  });
});

describe("loadEnv.mergeEnv (never override contract)", () => {
  it("sets keys not already present", () => {
    const target: Record<string, string | undefined> = {};
    mergeEnv(target, { FOO: "bar" });
    expect(target.FOO).toBe("bar");
  });

  it("never overrides a key already in the target (platform secrets win)", () => {
    const target: Record<string, string | undefined> = { SECRET: "from-platform" };
    mergeEnv(target, { SECRET: "from-dotenv", EXTRA: "added" });
    expect(target.SECRET).toBe("from-platform");
    expect(target.EXTRA).toBe("added");
  });
});
