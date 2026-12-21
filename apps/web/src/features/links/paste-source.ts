import { extractAddresses } from "@maillink/shared";
import type { ShareLinkCreateResponse, ShareLinkMatchItem } from "@maillink/shared";

// "原样行 + 链接"输出：粘贴进来的每一行原样保留，后面接上生成的取件链接。
// 例：`21-daemon.grace+meadow25@icloud.com----J(D#(jd32----3zdo3dj23j----[链接地址]`。
// 分隔符可填（默认 `----`）；原样行本身可能已经以分隔符结尾，此时不再重复加。

export const DEFAULT_JOINER = "----";
export const JOINER_MAX_LENGTH = 20;

/** 分隔符：去掉换行（输出必须一行一条），留空视为默认 */
export function normalizeJoiner(joiner: string): string {
  const cleaned = joiner.replace(/[\r\n]+/gu, "").trim();
  return cleaned === "" ? DEFAULT_JOINER : cleaned.slice(0, JOINER_MAX_LENGTH);
}

/** 拼接一行：原样行 + 分隔符 + 链接。原样行已以分隔符结尾时不重复加 */
export function joinLine(text: string, link: string, joiner: string): string {
  return text.endsWith(joiner) ? `${text}${link}` : `${text}${joiner}${link}`;
}

export type SourceLine = {
  /** 行号（与匹配结果里的 line 对应） */
  line: number;
  /** 这一行的原样内容 */
  text: string;
  /** 这一行提取出的地址（全小写）；没有为 null */
  addressLc: string | null;
};

/** 把粘贴的内容拆成"原样行 + 提取出的地址"，纯本地计算（与服务端同一份提取逻辑） */
export function readSourceLines(content: string): SourceLine[] {
  return extractAddresses(content).map((line) => ({ line: line.line, text: line.text, addressLc: line.address?.address_lc ?? null }));
}

export type UniqueMatchedMailbox = {
  id: number;
  address: string;
  status: "active" | "disabled";
  /** 该地址在粘贴内容里一共出现了几行（例如带 + 与不带 + 归到同一地址时 > 1） */
  lineCount: number;
};

/** 匹配结果里能用来生成链接的地址（已导入的），按 mailbox_id 去重并保持首次出现顺序 */
export function uniqueMatchedMailboxes(items: readonly ShareLinkMatchItem[]): UniqueMatchedMailbox[] {
  const byId = new Map<number, UniqueMatchedMailbox>();
  for (const item of items) {
    if (item.status !== "matched" || item.mailbox_id === null || item.address === null) continue;
    const existing = byId.get(item.mailbox_id);
    if (existing) {
      existing.lineCount += 1;
    } else {
      byId.set(item.mailbox_id, {
        id: item.mailbox_id,
        address: item.address,
        status: item.mailbox_status ?? "active",
        lineCount: 1,
      });
    }
  }
  return [...byId.values()];
}

/** 匹配结果里能用来生成链接的地址 id（已导入的），按出现顺序去重 */
export function matchedMailboxIds(items: readonly ShareLinkMatchItem[]): number[] {
  return uniqueMatchedMailboxes(items).map((item) => item.id);
}

export type AppendedRow = { line: number; text: string; url: string };

/**
 * 把"原样行"与创建结果配对：一址一链时按地址找到对应链接。
 * 只输出能配上的行：地址重复出现的行共用同一个链接。
 * 多地址合并为一个链接（combined 模式）时无法逐行对应，整体返回空数组，
 * 由调用方说明原因，不猜（否则同一个链接会被贴到多行上，买家拿到的是同一条）。
 */
export function pairLinesWithLinks(lines: readonly SourceLine[], result: ShareLinkCreateResponse): AppendedRow[] {
  if (result.items.some((item) => item.link.mailboxes.length !== 1)) return [];
  const byAddress = new Map<string, string>();
  for (const item of result.items) {
    const mailbox = item.link.mailboxes[0];
    if (mailbox !== undefined) byAddress.set(mailbox.address.toLowerCase(), item.url);
  }
  return lines.flatMap((line) => {
    if (line.addressLc === null) return [];
    const url = byAddress.get(line.addressLc);
    return url === undefined ? [] : [{ line: line.line, text: line.text, url }];
  });
}

/** 逐行拼成最终文本（每行一条，末尾带换行） */
export function renderAppended(rows: readonly AppendedRow[], joiner: string): string {
  if (rows.length === 0) return "";
  return `${rows.map((row) => joinLine(row.text, row.url, joiner)).join("\n")}\n`;
}
