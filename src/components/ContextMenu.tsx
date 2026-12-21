import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ContextMenuEntry =
  | { type: 'divider' }
  | { type: 'header'; label: string }
  | {
      type: 'item';
      label: string;
      shortcut?: string;
      checked?: boolean;
      danger?: boolean;
      disabled?: boolean;
      icon?: React.ReactNode;
      onClick: () => void;
    };

interface ContextMenuProps {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, entries, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxLeft = window.innerWidth - rect.width - pad;
    const maxTop = window.innerHeight - rect.height - pad;
    setPos({
      left: Math.max(pad, Math.min(x, maxLeft)),
      top: Math.max(pad, Math.min(y, maxTop)),
    });
  }, [x, y, entries]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onWheel = (e: WheelEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) {
        return;
      }
      onClose();
    };

    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="tv-ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      role="menu"
    >
      {entries.map((entry, idx) => {
        if (entry.type === 'divider') {
          return <div key={`div_${idx}`} className="tv-ctx-divider" />;
        }
        if (entry.type === 'header') {
          return (
            <div key={`hdr_${idx}`} className="tv-ctx-header">
              {entry.label}
            </div>
          );
        }
        return (
          <button
            key={`item_${idx}`}
            role="menuitem"
            className={`tv-ctx-item ${entry.danger ? 'danger' : ''} ${
              entry.disabled ? 'disabled' : ''
            }`}
            disabled={entry.disabled}
            onClick={() => {
              if (entry.disabled) return;
              entry.onClick();
              onClose();
            }}
          >
            <span className="tv-ctx-left">
              <span className="tv-ctx-icon">{entry.icon ?? null}</span>
              <span>{entry.label}</span>
            </span>
            <span className="tv-ctx-right">
              {entry.checked && <span className="tv-ctx-check">✓</span>}
              {entry.shortcut && <span className="tv-ctx-kbd">{entry.shortcut}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
};
