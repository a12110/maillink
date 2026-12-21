import { EMAIL_MAX_LENGTH } from "./limits";

// 从一行"账号----密码"这类文本里找出邮箱地址（前后端共用）。
//
// 只做一件事：从自由文本里取出候选邮箱并规范化，不做行内列解析（那是 worker 导入解析的事）。
// 口径（用户裁定）：
//   - 只取 @ 前的基础部分：`21-daemon.grace+meadow25@icloud.com` → `21-daemon.grace@icloud.com`，
//     丢弃 `+` 及其后的子地址标签。子地址是同一个邮箱的别名，库里统一按基础地址记一条。
//   - 行内其余文本（密码、备注等）一律不保留，也不写库。
//
// 为什么不用一条大正则一次匹配整行：地址后面紧跟 `----` 再接密码，密码里又可能出现 `@`、点、连字符，
// 贪婪匹配会把分隔符和密码吞进域名（`icloud.com----J`），懒惰匹配又会在域名中间截断。
// 这里逐字符扫描找 `@`，向两侧扩展到"邮箱字符"边界，再在**明确的两连字符分隔符**处截断：
//   - 域名：取第一个分隔符之前的部分（`icloud.com----J` → `icloud.com`）；
//   - 本地部分：取最后一个分隔符之后的部分（`密码----alias@x.com` → `alias`）。
//   连续两个以上的连字符只可能来自 `----` 分隔符；唯一的例外是 punycode 的 `xn--` 前缀。
//   截断之后按严格的地址语法校验，不合法就整行判为"没有地址"，**不做任何猜测性裁剪**：
//   `alias@icloud.comX` 就是 `alias@icloud.comX`（不会悄悄改成 `icloud.com`），
//   `.a@x.com` 判无效（不会悄悄改成 `a@x.com`）。宁可提示管理员核对，也不生成一个可能对应别人账号的地址。
//   - 一行里有多个 `@` 时从左往右试，取第一个能构成合法地址的（密码里的 `@` 不会抢走邮箱本身）。

/** 邮箱本地部分允许的字符（RFC 5322 atext，加上点） */
const LOCAL_CHARS = /[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]/u;
/** 域名字符扫描范围；连字符不能在标签首尾，由 isValidDomain 兜底 */
const DOMAIN_CHARS = /[A-Za-z0-9.-]/u;
/** 本地部分：atext 段以点分隔，点不能出现在首尾或连续出现 */
const LOCAL_PART = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/u;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu;
/** 顶级域：纯字母，或 punycode（xn-- 前缀） */
const TOP_LEVEL_DOMAIN = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/iu;
const LOCAL_PART_MAX_LENGTH = 64;
const DOMAIN_MAX_LENGTH = 253;
/** 向左扫描本地部分时最多看多少字符（超出就不可能是合法本地部分，避免在超长行上白扫） */
const LOCAL_SCAN_MAX = 200;
/** 一行里最多尝试几个 `@`（密码里偶尔有 `@`，但不会有几十个） */
const MAX_AT_ATTEMPTS = 32;

export type ExtractedAddress = {
  /** 规范化后的地址：去掉子地址标签、域名小写、本地部分保留原样大小写 */
  address: string;
  /** 全小写形式，用于去重与查库 */
  address_lc: string;
  /** 在原字符串里的起始下标（含） */
  start: number;
  /** 在原字符串里的结束下标（不含） */
  end: number;
  /** 原始文本里出现的完整写法（含子地址标签），仅供展示 */
  raw: string;
};

/**
 * text 里第一个"分隔符连字符段"（连续两个以上连字符）的下标；没有返回 -1。
 * punycode 的 `xn--` 前缀不算分隔符：所在标签以 `xn` 开头时跳过这一段。
 */
function firstSeparator(text: string): number {
  for (let index = text.indexOf("--"); index !== -1; index = text.indexOf("--", index + 1)) {
    const label = text.slice(0, index).split(".").at(-1) ?? "";
    if (!/xn$/iu.test(label)) return index;
  }
  return -1;
}

/**
 * text 里是否有"账号----密码"式的分隔符（连续两个以上连字符，punycode 的 `xn--` 不算）。
 * 调用方据此判断这一行是不是"混着其他文本"的写法。
 */
export function hasAddressSeparator(text: string): boolean {
  return firstSeparator(text) !== -1;
}

/** 域名是否合法：至少两个标签、每个标签首尾是字母数字、总长不超 253、顶级域像顶级域 */
function isValidDomain(domain: string): boolean {
  if (domain.length === 0 || domain.length > DOMAIN_MAX_LENGTH) return false;
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((label) => DOMAIN_LABEL.test(label))) return false;
  return TOP_LEVEL_DOMAIN.test(labels.at(-1) ?? "");
}

/** 去掉子地址标签：`local+tag` → `local`；本地部分里没有 `+` 时原样返回 */
function stripSubaddress(local: string): string {
  const plus = local.indexOf("+");
  return plus === -1 ? local : local.slice(0, plus);
}

/** 从 at（`@` 的位置）向左取本地部分字符，返回起始下标 */
function localStart(text: string, at: number): number {
  let index = at;
  while (index > 0 && at - index < LOCAL_SCAN_MAX && LOCAL_CHARS.test(text.charAt(index - 1))) index -= 1;
  return index;
}

/** 从 at 之后向右取域名字符，返回结束下标 */
function domainEnd(text: string, at: number): number {
  let index = at + 1;
  while (index < text.length && index - at <= DOMAIN_MAX_LENGTH && DOMAIN_CHARS.test(text.charAt(index))) index += 1;
  return index;
}

function buildAddress(text: string, at: number): ExtractedAddress | null {
  const start = localStart(text, at);
  // 域名：第一个分隔符之前；末尾的分隔符残留（点、连字符）去掉
  const domainScan = text.slice(at + 1, domainEnd(text, at));
  const cut = firstSeparator(domainScan);
  const domain = (cut === -1 ? domainScan : domainScan.slice(0, cut)).replace(/[.-]+$/u, "");
  if (!isValidDomain(domain.toLowerCase())) return null;
  // 本地部分：最后一个分隔符之后。
  // 分隔符段是"连续两个以上连字符"，末尾多出来的那一个连字符属于地址本身（`-foo@x.com` 是库里支持的合法地址，与导入规范化一致）
  const localScan = text.slice(start, at);
  const lastSeparator = localScan.lastIndexOf("--");
  const localStartIndex = lastSeparator === -1 ? start : start + lastSeparator + 2;
  const local = stripSubaddress(text.slice(localStartIndex, at));
  if (local.length === 0 || local.length > LOCAL_PART_MAX_LENGTH || !LOCAL_PART.test(local)) return null;
  const address = `${local}@${domain.toLowerCase()}`;
  if (address.length > EMAIL_MAX_LENGTH) return null;
  const end = at + 1 + domain.length;
  return { address, address_lc: address.toLowerCase(), start: localStartIndex, end, raw: text.slice(localStartIndex, end) };
}

/**
 * 找出 text 里的一个邮箱地址；找不到返回 null。
 * 多个 `@` 时从左往右试，取第一个能构成合法地址的。
 */
export function extractAddress(text: string): ExtractedAddress | null {
  let at = text.indexOf("@");
  for (let attempt = 0; attempt < MAX_AT_ATTEMPTS && at > 0; attempt += 1) {
    const found = buildAddress(text, at);
    if (found !== null) return found;
    at = text.indexOf("@", at + 1);
  }
  return null;
}

/**
 * 一行文本里提取出的地址及其原文。行内没有地址时 address 为 null，原文照常返回。
 * `text` 是这一行的原样内容（去掉首尾空白、不含换行），用于"原样行 + 链接"的拼接。
 */
export type ExtractedLine = {
  /** 这一行在原文本里的行号（从 1 开始，空行也计数） */
  line: number;
  text: string;
  address: ExtractedAddress | null;
};

/** 按行拆分（\r\n、\r、\n 都算换行），空行与纯空白行跳过 */
export function splitLines(content: string): string[] {
  return splitLinesWithNumbers(content).map((line) => line.text);
}

/** 与 splitLines 相同，但保留每行在原文本里的行号（预览里逐条指出是第几行） */
export function splitLinesWithNumbers(content: string): Array<{ line: number; text: string }> {
  return content
    .split(/\r\n|\r|\n/u)
    .map((text, index) => ({ line: index + 1, text: text.trim() }))
    .filter((line) => line.text !== "");
}

/**
 * 逐行提取：每行给出原文与提取出的地址。
 * 同一地址出现多次时全部保留（调用方自己决定怎么去重），顺序与输入一致。
 */
export function extractAddresses(content: string): ExtractedLine[] {
  return splitLinesWithNumbers(content).map(({ line, text }) => ({ line, text, address: extractAddress(text) }));
}
