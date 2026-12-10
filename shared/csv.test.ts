import { describe, it, expect } from "vitest";
import { csvField } from "./csv";

describe("csvField — spreadsheet formula-injection neutralization", () => {
  it.each([
    ["equals", "=1+2", "'=1+2"],
    ["plus", "+1", "'+1"],
    ["minus", "-1", "'-1"],
    ["at", "@cmd", "'@cmd"],
    ["tab", "\t=1", "'\t=1"],
  ])("neutralizes a leading %s", (_label, input, expected) => {
    expect(csvField(input)).toBe(expected);
  });

  it("neutralizes a leading CR (and then quotes, because CR also triggers quoting)", () => {
    expect(csvField("\rmalicious")).toBe('"\'\rmalicious"');
  });

  it("neutralizes the classic DDE payload", () => {
    expect(csvField("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
  });

  it("neutralizes AND quotes when the cell also contains commas/quotes", () => {
    expect(csvField('=HYPERLINK("http://evil","x")')).toBe('"\'=HYPERLINK(""http://evil"",""x"")"');
    expect(csvField("=a,b")).toBe('"\'=a,b"');
  });

  it("leaves interior dangerous characters alone (only the first character matters)", () => {
    expect(csvField("a=b")).toBe("a=b");
    expect(csvField("x + y")).toBe("x + y");
    expect(csvField("user@example.org")).toBe("user@example.org");
  });

  it("does not double-prefix a value that already starts with an apostrophe", () => {
    expect(csvField("'=x")).toBe("'=x");
  });
});

describe("csvField — RFC 4180 quoting", () => {
  it("passes plain text through unchanged", () => {
    expect(csvField("hello world")).toBe("hello world");
  });

  it("quotes commas", () => {
    expect(csvField("a,b")).toBe('"a,b"');
  });

  it("quotes and doubles embedded quotes", () => {
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
  });

  it("quotes LF and CRLF content", () => {
    expect(csvField("a\nb")).toBe('"a\nb"');
    expect(csvField("a\r\nb")).toBe('"a\r\nb"');
  });
});

describe("csvField — value coercion", () => {
  it("renders null and undefined as empty cells", () => {
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
    expect(csvField("")).toBe("");
  });

  it("stringifies numbers and booleans", () => {
    expect(csvField(42)).toBe("42");
    expect(csvField(0)).toBe("0");
    expect(csvField(true)).toBe("true");
    expect(csvField(false)).toBe("false");
  });

  it("treats a negative number as text (documented tradeoff — the '-' prefix is neutralized)", () => {
    expect(csvField(-5)).toBe("'-5");
  });
});
