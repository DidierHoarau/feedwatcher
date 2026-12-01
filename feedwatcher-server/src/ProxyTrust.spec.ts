import { ProxyTrustParse } from "./ProxyTrust";

describe("ProxyTrustParse", () => {
  test.each([undefined, null, false, "", "  ", "false", "FALSE", "0", "no", "off"])(
    "disables proxy trust for %p",
    (raw) => {
      const result = ProxyTrustParse(raw);
      expect(result.trustProxy).toBe(false);
      expect(result.description).toContain("X-Forwarded-For is ignored");
    },
  );

  test.each([true, "true", "TRUE", "1", "yes", "on"])(
    "trusts only the immediate proxy for %p",
    (raw) => {
      const result = ProxyTrustParse(raw);
      expect(typeof result.trustProxy).toBe("function");
      const fn = result.trustProxy as (address: string, hop: number) => boolean;
      expect(fn("127.0.0.1", 0)).toBe(true);
      expect(fn("203.0.113.1", 1)).toBe(false);
      expect(result.description).toContain("immediate proxy");
    },
  );

  test("parses a comma-separated list of IPs and CIDRs", () => {
    const result = ProxyTrustParse("127.0.0.1/32, ::1/128, 10.0.0.0/8");
    expect(result.trustProxy).toEqual([
      "127.0.0.1/32",
      "::1/128",
      "10.0.0.0/8",
    ]);
    expect(result.description).toContain("127.0.0.1/32");
    expect(result.description).toContain("::1/128");
    expect(result.description).toContain("10.0.0.0/8");
  });

  test("accepts bare IP addresses without a prefix", () => {
    const result = ProxyTrustParse("192.0.2.1,2001:db8::1");
    expect(result.trustProxy).toEqual(["192.0.2.1", "2001:db8::1"]);
  });

  test.each([
    "not-an-ip",
    "10.0.0.0/33",
    "10.0.0.0/0",
    "1.2.3.4/abc",
    "1.2.3.4/32/8",
    "10.0.0.0/8, nope",
  ])("rejects the invalid value %p", (raw) => {
    expect(() => ProxyTrustParse(raw)).toThrow(/Invalid TRUST_PROXY/);
  });

  test("rejects a non-string, non-boolean value", () => {
    expect(() => ProxyTrustParse(42)).toThrow(/Invalid TRUST_PROXY/);
    expect(() => ProxyTrustParse({})).toThrow(/Invalid TRUST_PROXY/);
  });
});
