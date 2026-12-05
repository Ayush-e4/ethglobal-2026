import { describe, expect, it } from "vitest";
import { hostIsPublic, isPrivateIp } from "./netguard";

describe("isPrivateIp", () => {
  it("blocks private, loopback, link-local, CGNAT, metadata and reserved IPv4", () => {
    for (const ip of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "127.255.255.255",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "192.0.0.1",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
    ])
      expect(isPrivateIp(ip), ip).toBe(true);
  });

  it("allows public IPv4, including neighbours of the blocked ranges", () => {
    for (const ip of [
      "93.184.216.34",
      "8.8.8.8",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.0.1",
      "172.32.0.1",
      "169.255.0.1",
      "11.0.0.1",
    ])
      expect(isPrivateIp(ip), ip).toBe(false);
  });

  it("blocks private IPv6, in short and long forms", () => {
    for (const ip of [
      "::",
      "::1",
      "0:0:0:0:0:0:0:1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fe80::1%eth0",
      "febf::1",
      "fec0::1",
      "ff02::1",
      "2001:db8::1",
      "2001:0:4136:e378::1",
    ])
      expect(isPrivateIp(ip), ip).toBe(true);
  });

  it("blocks IPv4 addresses hidden in IPv6 (mapped, compatible, NAT64, 6to4)", () => {
    for (const ip of [
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "::ffff:10.0.0.1",
      "::127.0.0.1",
      "64:ff9b::169.254.169.254",
      "64:ff9b::a00:1",
      "2002:7f00:1::1",
      "2002:a9fe:a9fe::",
    ])
      expect(isPrivateIp(ip), ip).toBe(true);
  });

  it("allows public IPv6 and the public IPv4 inside it", () => {
    for (const ip of [
      "2606:2800:220:1:248:1893:25c8:1946",
      "2001:4860:4860::8888",
      "::ffff:8.8.8.8",
      "64:ff9b::808:808",
      "2002:808:808::1",
    ])
      expect(isPrivateIp(ip), ip).toBe(false);
  });

  it("treats things that are not addresses as private", () => {
    for (const ip of ["", "example.com", "1.2.3", "::g", "1::2::3"])
      expect(isPrivateIp(ip), ip).toBe(true);
  });
});

describe("hostIsPublic", () => {
  const to = (...addrs: string[]) => ({
    lookup: async () => addrs.map((address) => ({ address })),
  });

  it("refuses a public-looking name that resolves to a private address", async () => {
    expect(await hostIsPublic("evil.example", to("127.0.0.1"))).toBe(false);
    expect(await hostIsPublic("evil.example", to("169.254.169.254"))).toBe(false);
    expect(await hostIsPublic("evil.example", to("::1"))).toBe(false);
  });

  it("refuses a name if any one of its addresses is private", async () => {
    expect(await hostIsPublic("mixed.example", to("93.184.216.34", "10.0.0.5"))).toBe(false);
  });

  it("allows a name that resolves only to public addresses", async () => {
    expect(await hostIsPublic("ok.example", to("93.184.216.34", "2606:2800:220:1::1"))).toBe(true);
  });

  it("refuses a name that does not resolve, and checks address literals without a lookup", async () => {
    expect(
      await hostIsPublic("nx.example", {
        lookup: async () => Promise.reject(new Error("ENOTFOUND")),
      }),
    ).toBe(false);
    expect(await hostIsPublic("nx.example", to())).toBe(false);
    expect(await hostIsPublic("10.0.0.1")).toBe(false);
    expect(await hostIsPublic("[::ffff:7f00:1]")).toBe(false);
    expect(await hostIsPublic("93.184.216.34")).toBe(true);
  });
});
