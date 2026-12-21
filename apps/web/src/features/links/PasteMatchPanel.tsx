import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { MAILBOX_LIMITS } from "@maillink/shared";
import type { ShareLinkMatchItem, ShareLinkMatchResponse } from "@maillink/shared";
import { api } from "../../api/instance";
import { describeError } from "../../lib/messages";
import { Button, Checkbox, ErrorCallout, TextAreaField } from "../../ui";
import type { PickedMailbox } from "./MailboxPicker";
import { matchedMailboxIds, uniqueMatchedMailboxes } from "./paste-source";
import type { UniqueMatchedMailbox } from "./paste-source";

const PASTE_HINT =
  "每行一个，可以直接粘贴 `账号----密码` 这类内容：自动提取完整邮箱地址（带 `+` 与不带 `+` 会分别匹配）去匹配已导入的收件地址，" +
  "其余文本不会保存。没导入过的地址不会自动导入，会列出来让你先去导入。";

type Props = {
  /** 粘贴框里的内容（由父组件持有，结果页要用它拼"原样行 + 链接"） */
  content: string;
  onContentChange: (content: string) => void;
  /** 用选中的地址替换当前选择 */
  onApply: (mailboxes: PickedMailbox[]) => void;
  max: number;
};

function localError(content: string): string | null {
  if (content.trim() === "") return "请先粘贴内容";
  if (content.length > MAILBOX_LIMITS.importMaxChars) return `内容超过 ${MAILBOX_LIMITS.importMaxChars.toLocaleString("en-US")} 个字符，请分批处理`;
  return null;
}

type RowProps = { item: UniqueMatchedMailbox; checked: boolean; onToggle: (id: number) => void };

function MatchedRow({ item, checked, onToggle }: RowProps) {
  return (
    <li>
      <Checkbox checked={checked} onChange={() => onToggle(item.id)}>
        <span className="mono">{item.address}</span>
        {item.lineCount > 1 ? <span className="dim">（{item.lineCount} 行）</span> : null}
        {item.status === "disabled" ? <span className="field-error">已停用：买家收不到新邮件</span> : null}
      </Checkbox>
    </li>
  );
}

function UnmatchedList({ items, title, hint }: { items: readonly ShareLinkMatchItem[]; title: string; hint: string }) {
  if (items.length === 0) return null;
  return (
    <details className="import-group">
      <summary>
        {title}（{items.length}）
      </summary>
      <p className="field-hint">{hint}</p>
      <ul className="picker-list">
        {items.map((item) => (
          <li key={item.line}>
            <span className="mono" title={item.text}>{item.address ?? item.text}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

type ResultProps = {
  result: ShareLinkMatchResponse;
  checked: ReadonlySet<number>;
  onToggle: (id: number) => void;
  onApply: () => void;
  max: number;
};

/** 匹配结果：勾选要生成链接的地址；没导入的与提取不出的只列出，不自动处理 */
function MatchResult({ result, checked, onToggle, onApply, max }: ResultProps) {
  const matched = uniqueMatchedMailboxes(result.items);
  const tooMany = checked.size > max;
  const dupNote = result.summary.matched > matched.length ? `（合并为 ${matched.length} 个不同地址）` : "";
  return (
    <div className="step-body">
      <p className="field-hint" role="status">
        匹配到 {result.summary.matched} 行{dupNote}，未导入 {result.summary.missing} 个，提取不出地址 {result.summary.invalid} 行。
      </p>
      {matched.length > 0 ? (
        <ul className="picker-list">
          {matched.map((item) => (
            <MatchedRow key={item.id} item={item} checked={checked.has(item.id)} onToggle={onToggle} />
          ))}
        </ul>
      ) : (
        <p className="field-hint">没有匹配到已导入的地址：先到“收件地址”页导入，再回来匹配。</p>
      )}
      <UnmatchedList items={result.items.filter((item) => item.status === "missing")} title="这些地址还没有导入" hint="不会自动导入。请到“收件地址”页导入后再匹配。" />
      <UnmatchedList items={result.items.filter((item) => item.status === "invalid")} title="这些行里提取不出邮箱地址" hint="请检查是否粘贴完整。" />
      {tooMany ? <p className="field-error">选中了 {checked.size} 个，超过一次最多 {max} 个，请减少选择。</p> : null}
      <div className="form-actions">
        <Button variant="primary" disabled={checked.size === 0 || tooMany} onClick={onApply}>
          用选中的 {checked.size} 个地址替换上面的选择
        </Button>
      </div>
    </div>
  );
}

/** 粘贴内容 → 匹配已导入的收件地址 → 勾选要生成链接的地址 */
export function PasteMatchPanel({ content, onContentChange, onApply, max }: Props) {
  const [result, setResult] = useState<ShareLinkMatchResponse | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [touched, setTouched] = useState(false);
  const match = useMutation({
    mutationFn: () => api.matchLinkMailboxes({ content }),
    onSuccess: (response) => {
      setResult(response);
      setChecked(new Set(matchedMailboxIds(response.items)));
    },
  });
  const error = touched ? localError(content) : null;

  const toggle = (id: number) =>
    setChecked((current) => new Set(current.has(id) ? [...current].filter((value) => value !== id) : [...current, id]));

  const apply = () => {
    const picked = uniqueMatchedMailboxes(result?.items ?? [])
      .filter((item) => checked.has(item.id))
      .map((item) => ({ id: item.id, address: item.address }));
    onApply(picked);
  };

  return (
    <fieldset className="form-section">
      <legend className="section-title">或者：粘贴内容，自动匹配地址</legend>
      <TextAreaField
        label="粘贴账号内容"
        mono
        rows={5}
        spellCheck={false}
        placeholder={"21-daemon.grace+meadow25@icloud.com----J(D#(jd32----3zdo3dj23j\n21-daemon.grace+meadow25@icloud.com--J(D#(jd32--3zdo3dj23j"}
        value={content}
        onChange={(event) => onContentChange(event.target.value)}
        error={error ?? undefined}
        hint={PASTE_HINT}
      />
      <div className="form-actions">
        <Button
          busy={match.isPending}
          busyLabel="匹配中…"
          onClick={() => {
            setTouched(true);
            if (localError(content) === null) match.mutate();
          }}
        >
          匹配已导入的地址
        </Button>
      </div>
      {match.isError ? <ErrorCallout title="匹配失败" {...describeError(match.error)} /> : null}
      {result ? <MatchResult result={result} checked={checked} onToggle={toggle} onApply={apply} max={max} /> : null}
    </fieldset>
  );
}
