import { describe, expect, it } from "vitest";
import type { ShareLinkCreateResponse, ShareLinkMatchItem } from "@maillink/shared";
import { DEFAULT_JOINER, joinLine, matchedMailboxIds, normalizeJoiner, pairLinesWithLinks, readSourceLines, renderAppended, uniqueMatchedMailboxes } from "./paste-source";

const FOUR_DASH = "21-daemon.grace+meadow25@icloud.com----J(D#(jd32----3zdo3dj23j";
const TWO_DASH = "21-daemon.grace+meadow25@icloud.com--J(D#(jd32--3zdo3dj23j";

function createResult(pairs: ReadonlyArray<[address: string, url: string]>): ShareLinkCreateResponse {
  return {
    items: pairs.map(([address, url], index) => ({
      link: {
        id: index + 1,
        name: null,
        order_ref: null,
        public_title: null,
        public_note: null,
        token_hint: "abc123",
        rule_group: { id: 1, name: "仅验证码" },
        status: "active" as const,
        state: "active" as const,
        valid_from: null,
        expires_at: null,
        expire_after_first_access_sec: null,
        effective_expires_at: null,
        access: { has_password: false, turnstile: false, reveal: "auto" as const, ip_allow: [], country_allow: [], poll_interval_sec: 10, api: true },
        anchor_reset_at: null,
        first_access_at: null,
        last_access_at: null,
        mailboxes: [{ id: index + 1, address, status: "active" }],
        device_count: 0,
        country_count: 0,
        deliveries_24h: 0,
        deliveries_total: 0,
        anomalies: [],
        created_at: 1,
        updated_at: 1,
      },
      token: "t",
      url,
    })),
    warnings: [],
  };
}

describe("分隔符", () => {
  it("默认 ----；空白与换行清掉（输出必须一行一条）", () => {
    expect(DEFAULT_JOINER).toBe("----");
    expect(normalizeJoiner("")).toBe("----");
    expect(normalizeJoiner("   ")).toBe("----");
    expect(normalizeJoiner("--\n--")).toBe("----");
    expect(normalizeJoiner(" | ")).toBe("|");
  });

  it("拼接：原样行 + 分隔符 + 链接；原样行已以分隔符结尾时不重复加", () => {
    expect(joinLine("a@x.com----pw", "https://h/s/T", "----")).toBe("a@x.com----pw----https://h/s/T");
    expect(joinLine("a@x.com----pw----", "https://h/s/T", "----")).toBe("a@x.com----pw----https://h/s/T");
    expect(joinLine("a@x.com", "https://h/s/T", " | ")).toBe("a@x.com | https://h/s/T");
  });
});

describe("readSourceLines", () => {
  it("每行给出原文与提取出的完整地址（全小写，保留 + 标签），行号按原文本计", () => {
    expect(readSourceLines(`${FOUR_DASH}\n\n只有密码\n${TWO_DASH}`)).toEqual([
      { line: 1, text: FOUR_DASH, addressLc: "21-daemon.grace+meadow25@icloud.com" },
      { line: 3, text: "只有密码", addressLc: null },
      { line: 4, text: TWO_DASH, addressLc: "21-daemon.grace+meadow25@icloud.com" },
    ]);
  });
});

describe("matchedMailboxIds 与 uniqueMatchedMailboxes", () => {
  const item = (line: number, mailbox_id: number | null, address?: string): ShareLinkMatchItem => ({
    line,
    text: `line ${line}`,
    address: mailbox_id === null ? null : (address ?? `a${line}@x.com`),
    status: mailbox_id === null ? "missing" : "matched",
    mailbox_id,
    mailbox_status: mailbox_id === null ? null : "active",
  });

  it("按出现顺序去重，跳过没导入的；重复命中同一 mailbox_id 累加 lineCount（避免提交重复 id）", () => {
    const items = [
      item(1, 5, "21-daemon.grace@icloud.com"),
      item(2, null),
      item(3, 5, "21-daemon.grace@icloud.com"),
      item(4, 7, "other@icloud.com"),
    ];
    expect(matchedMailboxIds(items)).toEqual([5, 7]);
    expect(uniqueMatchedMailboxes(items)).toEqual([
      { id: 5, address: "21-daemon.grace@icloud.com", status: "active", lineCount: 2 },
      { id: 7, address: "other@icloud.com", status: "active", lineCount: 1 },
    ]);
  });
});

describe("pairLinesWithLinks 与 renderAppended", () => {
  it("按完整地址把原样行与链接配对；带 + 与不带 + 各自对应自己的链接、互不串行", () => {
    const plainLine = "21-daemon.grace@icloud.com----pw2";
    const lines = readSourceLines(`${FOUR_DASH}\n${plainLine}`);
    const rows = pairLinesWithLinks(lines, createResult([
      ["21-daemon.grace+meadow25@icloud.com", "https://h/s/T1"],
      ["21-daemon.grace@icloud.com", "https://h/s/T2"],
    ]));
    expect(rows.map((row) => row.line)).toEqual([1, 2]);
    expect(renderAppended(rows, "----")).toBe(`${FOUR_DASH}----https://h/s/T1\n${plainLine}----https://h/s/T2\n`);
  });

  it("同一地址出现两次：两行共用同一个链接", () => {
    const lines = readSourceLines(`${FOUR_DASH}\n${TWO_DASH}`);
    const rows = pairLinesWithLinks(lines, createResult([["21-daemon.grace+meadow25@icloud.com", "https://h/s/T1"]]));
    expect(rows).toHaveLength(2);
    expect(renderAppended(rows, "--")).toBe(`${FOUR_DASH}--https://h/s/T1\n${TWO_DASH}--https://h/s/T1\n`);
  });

  it("没有提取出地址、或地址没有生成链接的行不输出（不猜）", () => {
    const lines = readSourceLines("只有密码没有邮箱\nc@x.com----pw");
    const rows = pairLinesWithLinks(lines, createResult([["b@x.com", "https://h/s/T2"]]));
    expect(rows).toEqual([]);
    expect(renderAppended(rows, "----")).toBe("");
  });

  it("合并为一链（一个链接绑多个地址）：无法逐行对应，返回空（不把同一个链接贴到多行上）", () => {
    const lines = readSourceLines("a@x.com----pw\nb@x.com----pw");
    const result = createResult([["a@x.com", "https://h/s/T"]]);
    const combined: ShareLinkCreateResponse = {
      ...result,
      items: [{ ...result.items[0]!, link: { ...result.items[0]!.link, mailboxes: [{ id: 1, address: "a@x.com", status: "active" }, { id: 2, address: "b@x.com", status: "active" }] } }],
    };
    expect(pairLinesWithLinks(lines, combined)).toEqual([]);
    expect(renderAppended(pairLinesWithLinks(lines, combined), "----")).toBe("");
  });
});
