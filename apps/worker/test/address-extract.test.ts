import { describe, expect, it } from "vitest";
import { extractAddress, extractAddresses, splitLines } from "@maillink/shared";

// 用户实际会粘贴的两种写法：四连字符与两连字符分隔，密码里带括号、#、大小写与数字。
const FOUR_DASH = "21-daemon.grace+meadow25@icloud.com----J(D#(jd32----3zdo3dj23j";
const TWO_DASH = "21-daemon.grace+meadow25@icloud.com--J(D#(jd32--3zdo3dj23j";
const FULL = "21-daemon.grace+meadow25@icloud.com";

describe("extractAddress：从一行文本里提取邮箱", () => {
  it("四连字符分隔：保留完整地址（含 + 子地址标签），丢弃后面的密码", () => {
    const found = extractAddress(FOUR_DASH);
    expect(found).toMatchObject({ address: FULL, address_lc: FULL, raw: FULL });
    // 原文区间只覆盖邮箱本身，不含分隔符与密码
    expect(FOUR_DASH.slice(found?.start ?? 0, found?.end ?? 0)).toBe(found?.raw);
  });

  it("两连字符分隔：同样提取出完整地址", () => {
    expect(extractAddress(TWO_DASH)?.address).toBe(FULL);
  });

  it("带 + 与不带 + 的同一邮箱作为两个独立地址分别提取", () => {
    expect(extractAddress("21-daemon.grace+meadow25@icloud.com----pw1")?.address).toBe("21-daemon.grace+meadow25@icloud.com");
    expect(extractAddress("21-daemon.grace@icloud.com----pw2")?.address).toBe("21-daemon.grace@icloud.com");
  });

  it("没有子地址标签时原样保留", () => {
    expect(extractAddress("plain.name@example.com----pw")?.address).toBe("plain.name@example.com");
  });

  it("行内没有地址：返回 null（调用方据此提示）", () => {
    expect(extractAddress("J(D#(jd32----3zdo3dj23j")).toBeNull();
    expect(extractAddress("")).toBeNull();
    expect(extractAddress("no-at-sign")).toBeNull();
  });

  it("域名小写、本地部分保留大小写与 + 标签（与导入规范化一致）", () => {
    expect(extractAddress("Foo.Bar+tag@Example.COM----pw")?.address).toBe("Foo.Bar+tag@example.com");
    expect(extractAddress("Foo.Bar@Example.COM")?.address_lc).toBe("foo.bar@example.com");
  });

  it("密码里出现 @：仍取邮箱本身，不把密码粘进来", () => {
    expect(extractAddress("alias@icloud.com----other@evil.test")?.address).toBe("alias@icloud.com");
    expect(extractAddress("alias@icloud.com----pw@")?.address).toBe("alias@icloud.com");
  });

  it("地址后面跟普通字符（没有分隔符）：整段就是地址，不做猜测性裁剪", () => {
    // 失败关闭：宁可让管理员核对，也不悄悄改成一个可能对应别人账号的地址
    expect(extractAddress("alias@icloud.comX")?.address).toBe("alias@icloud.comx");
    expect(extractAddress("alias@icloud.com----pw")?.address).toBe("alias@icloud.com");
    expect(extractAddress("alias@icloud.com,OpenAI,备注")?.address).toBe("alias@icloud.com");
  });

  it("邮箱前面有分隔符（密码在前）：只取分隔符之后的本地部分", () => {
    expect(extractAddress("3zdo3dj23j----alias@icloud.com")?.address).toBe("alias@icloud.com");
    expect(extractAddress("pw--alias.name@icloud.com--pw")?.address).toBe("alias.name@icloud.com");
  });

  it("地址后紧跟单个连字符再接分隔符：末尾的连字符不算进域名", () => {
    expect(extractAddress("alias@icloud.com-----pw")?.address).toBe("alias@icloud.com");
  });

  it("以连字符开头的合法地址保留（库里有测试守着这种地址）", () => {
    expect(extractAddress("-foo@x.com----pw")?.address).toBe("-foo@x.com");
  });

  it("多级域名与 punycode 顶级域", () => {
    expect(extractAddress("a.b@mail.privaterelay.appleid.com----pw")?.address).toBe("a.b@mail.privaterelay.appleid.com");
    expect(extractAddress("a@xn--fiqs8s.com----pw")?.address).toBe("a@xn--fiqs8s.com");
  });

  it("无效形态不提取：缺顶级域、本地部分以点开头或连续点、纯数字顶级域", () => {
    expect(extractAddress("a@b")).toBeNull();
    expect(extractAddress(".a@x.com----pw")).toBeNull();
    expect(extractAddress("a..b@x.com----pw")).toBeNull();
    expect(extractAddress("a@x.123")).toBeNull();
    expect(extractAddress("@x.com")).toBeNull();
  });

  it("超长不提取：本地部分超过 64 或整段超过 254", () => {
    expect(extractAddress(`${"a".repeat(65)}@x.com`)).toBeNull();
    expect(extractAddress(`${"a".repeat(60)}@${"b".repeat(200)}.com`)).toBeNull();
  });
});

describe("splitLines 与 extractAddresses", () => {
  it("空行与纯空白行跳过；三种换行都识别；首尾空白去掉", () => {
    expect(splitLines("a\r\n\r b \n\nc\r")).toEqual(["a", "b", "c"]);
    expect(splitLines("")).toEqual([]);
  });

  it("逐行给出原文与提取结果，顺序与输入一致，没有地址的行 address 为 null；行号按原文本计（空行也计数）", () => {
    const lines = extractAddresses(`${FOUR_DASH}\n\n只有密码没有邮箱\n${TWO_DASH}`);
    expect(lines.map((line) => line.text)).toEqual([FOUR_DASH, "只有密码没有邮箱", TWO_DASH]);
    expect(lines.map((line) => line.address?.address ?? null)).toEqual([FULL, null, FULL]);
    expect(lines.map((line) => line.line)).toEqual([1, 3, 4]);
  });
});
