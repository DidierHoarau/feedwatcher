import type { FastifyServerOptions } from "fastify";
import * as net from "net";

export interface TrustProxySetting {
  trustProxy: FastifyServerOptions["trustProxy"];
  description: string;
}

// Trust only the immediate peer (hop 0). req.ip then resolves to the
// right-most X-Forwarded-For value added by that proxy; extra client-supplied
// hops further left stay untrusted.
const TRUST_IMMEDIATE_PROXY = (_address: string, hop: number): boolean =>
  hop === 0;

const DISABLED: TrustProxySetting = {
  trustProxy: false,
  description: "disabled (X-Forwarded-For is ignored)",
};
const IMMEDIATE: TrustProxySetting = {
  trustProxy: TRUST_IMMEDIATE_PROXY,
  description: "enabled for the immediate proxy",
};

// Parses the TRUST_PROXY setting: "false" (default, never trust forwarding
// headers), "true" (trust the immediate proxy only) or a comma-separated list
// of trusted IPs/CIDRs. Throws on invalid input so the caller can fail fast.
export function ProxyTrustParse(raw: unknown): TrustProxySetting {
  if (raw === undefined || raw === null) return DISABLED;
  if (typeof raw === "boolean") return raw ? IMMEDIATE : DISABLED;
  if (typeof raw !== "string") {
    throw new Error(
      'Invalid TRUST_PROXY value: expected "false", "true" or a comma-separated list of IPs/CIDRs',
    );
  }
  const value = raw.trim();
  const normalized = value.toLowerCase();
  if (["", "false", "0", "no", "off"].includes(normalized)) return DISABLED;
  if (["true", "1", "yes", "on"].includes(normalized)) return IMMEDIATE;
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) return DISABLED;
  for (const entry of entries) {
    if (!isIpOrCidr(entry)) {
      throw new Error(
        `Invalid TRUST_PROXY entry "${entry}": expected an IP address or CIDR such as 127.0.0.1/32 or ::1/128`,
      );
    }
  }
  return {
    trustProxy: entries,
    description: `enabled for trusted addresses: ${entries.join(", ")}`,
  };
}

function isIpOrCidr(entry: string): boolean {
  const parts = entry.split("/");
  if (parts.length > 2) return false;
  const kind = net.isIP(parts[0]);
  if (kind === 0) return false;
  if (parts.length === 1) return true;
  if (!/^\d+$/.test(parts[1])) return false;
  const prefix = Number(parts[1]);
  const max = kind === 4 ? 32 : 128;
  return prefix >= 1 && prefix <= max;
}
