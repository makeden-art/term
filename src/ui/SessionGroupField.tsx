import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { normalizeGroupPath } from "./groupTree";

export type SessionGroupFieldHandle = { flush: () => void };

type Props = {
  sessionId: string;
  committedGroup: string;
  /** Существующий id `<datalist>` в разметке (подсказки групп). */
  listId?: string;
  onCommit: (normalized: string) => void;
};

/**
 * Поле «Группа» держит текст локально — набор не ре-рендерит всё приложение.
 * Сохранение: blur, Enter или ref.flush() (например при закрытии панели).
 */
export const SessionGroupField = forwardRef<SessionGroupFieldHandle, Props>(function SessionGroupField(
  { sessionId, committedGroup, listId = "groups-list", onCommit },
  ref
) {
  const [value, setValue] = useState(committedGroup);
  const skipBlurFlushRef = useRef(false);

  useLayoutEffect(() => {
    setValue(committedGroup);
  }, [sessionId, committedGroup]);

  const flush = useCallback(() => {
    const norm = normalizeGroupPath(value);
    const cur = normalizeGroupPath(committedGroup);
    if (norm === cur) return;
    onCommit(norm);
  }, [value, committedGroup, onCommit]);

  useImperativeHandle(ref, () => ({ flush }), [flush]);

  return (
    <input
      list={listId}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (skipBlurFlushRef.current) {
          skipBlurFlushRef.current = false;
          return;
        }
        flush();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        skipBlurFlushRef.current = true;
        flush();
        (e.currentTarget as HTMLInputElement).blur();
      }}
      placeholder="PROXMOX | DEV | DB"
      title="Уровни через « | ». Применение: Enter или уход с поля."
    />
  );
});
