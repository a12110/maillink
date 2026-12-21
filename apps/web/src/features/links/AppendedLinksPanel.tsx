import { Copy, Download } from "lucide-react";
import { useState } from "react";
import { errorLine } from "../../lib/messages";
import { Button, Callout, Checkbox, TextField } from "../../ui";
import type { ShareLinkCreateResponse } from "@maillink/shared";
import { DEFAULT_JOINER, normalizeJoiner, pairLinesWithLinks, readSourceLines, renderAppended } from "./paste-source";
import type { SourceLine } from "./paste-source";

const APPEND_HINT =
  "每一行按你粘贴的原样保留，后面接上对应地址的取件链接：原样行----链接。链接只在这一页显示一次，关闭后不再显示。";

function download(content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "取件链接-原样行.txt";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

type Props = {
  /** 第 1 步粘贴的内容；没粘贴过就不显示这个面板 */
  pasted: string;
  result: ShareLinkCreateResponse;
};

/** 可选输出：原样行 + 分隔符 + 链接。只在一址一链时能逐行对应 */
export function AppendedLinksPanel({ pasted, result }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [joiner, setJoiner] = useState(DEFAULT_JOINER);
  const [copied, setCopied] = useState<string | null>(null);
  const [lines] = useState<SourceLine[]>(() => readSourceLines(pasted));
  const rows = pairLinesWithLinks(lines, result);
  const effective = normalizeJoiner(joiner);
  const content = renderAppended(rows, effective);
  const unpaired = lines.length - rows.length;

  if (lines.length === 0) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied("已复制到剪贴板");
    } catch (cause) {
      setCopied(`复制失败：${errorLine(cause)}`);
    }
  };

  return (
    <section className="export-panel" aria-label="原样行加链接">
      <Checkbox checked={enabled} onChange={(event) => setEnabled(event.target.checked)}>
        同时输出“原样行 + 链接”
      </Checkbox>
      {enabled ? (
        <>
          <TextField
            label="分隔符"
            mono
            value={joiner}
            hint={`默认 ${DEFAULT_JOINER}；原样行已经以分隔符结尾时不重复加。`}
            onChange={(event) => setJoiner(event.target.value)}
          />
          {rows.length === 0 ? (
            <Callout tone="warning" title="没有可以逐行对应的地址">
              只有“一址一链”时才能把每一行和它的链接对上。请检查：地址是否都已导入并选中；合并为一链的链接无法逐行对应。
            </Callout>
          ) : (
            <>
              {unpaired > 0 ? (
                <Callout tone="warning" title={`有 ${unpaired} 行没有配上链接`}>
                  这些行没有提取出地址，或者对应地址没有生成链接，下面只输出配上的 {rows.length} 行。
                </Callout>
              ) : null}
              <p className="field-hint">{APPEND_HINT}</p>
              <textarea className="input export-text" readOnly value={content} aria-label="原样行加链接的内容" onFocus={(event) => event.currentTarget.select()} />
              <div className="form-actions">
                <Button onClick={() => void copy()}>
                  <Copy />
                  复制
                </Button>
                <Button onClick={() => download(content)}>
                  <Download />
                  下载文件
                </Button>
                {copied ? <span className="field-hint" role="status">{copied}</span> : null}
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
