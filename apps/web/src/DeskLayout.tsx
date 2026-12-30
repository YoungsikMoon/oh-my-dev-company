import { t as tr } from './i18n.ts';
import { useEffect, useState, useRef, type ReactNode } from 'react';
import { defaults, fitColumns, parseLayout, type Layout } from './inboxModel';
import { Drawer } from '@mui/material';

export function useLayout() {
  const [layout, set] = useState(() => {
    try {
      const value = localStorage.getItem('office.layout.v1');
      return !value && localStorage.getItem('office.folded') === 'yes'
        ? { ...defaults, railHidden: true }
        : parseLayout(value);
    } catch {
      return defaults;
    }
  });
  const [width, resize] = useState(window.innerWidth);
  const [mobile, menu] = useState(false);
  const [full, focus] = useState(false);
  const compact = width < 1060,
    single = width < 800;
  useEffect(() => {
    const update = () => resize(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  useEffect(() => {
    if (!compact) menu(false);
  }, [compact]);
  useEffect(() => {
    try {
      localStorage.setItem('office.layout.v1', JSON.stringify(layout));
    } catch {}
  }, [layout]);
  function change(diff: Partial<Layout>) {
    set((prev) => ({ ...prev, ...diff }));
  }
  return { layout, change, compact, single, mobile, menu, width, full, focus };
}
export type Desk = ReturnType<typeof useLayout>;

export function showsInbox(desk: Desk, selected: boolean) {
  return !selected || (!desk.single && !desk.full && !desk.layout.inboxHidden);
}

function Divider({
  label,
  value,
  min,
  max,
  reset,
  onValue,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  reset: number;
  onValue: (value: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const update = (n: number) => onValue(Math.max(min, Math.min(max, Math.round(n))));
  return (
    <div
      className="pane-grip"
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      tabIndex={0}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      title={label + tr('desk.dragOrUseTheArrowKeysToResize')}
      onPointerDown={(e) => {
        if (e.button === 0) {
          e.preventDefault();
          start.current = { x: e.clientX, width: value };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (s && e.currentTarget.hasPointerCapture(e.pointerId)) update(s.width + e.clientX - s.x);
      }}
      onLostPointerCapture={() => {
        start.current = null;
      }}
      onDoubleClick={() => update(reset)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 32 : 8;
        const keys: Record<string, number> = {
          ArrowLeft: value - step,
          ArrowRight: value + step,
          Home: min,
          End: max,
          Enter: reset,
        };
        if (Object.hasOwn(keys, e.key)) {
          e.preventDefault();
          update(keys[e.key]);
        }
      }}
    />
  );
}

export function DeskLayout({
  desk,
  nav,
  list,
  children,
  selected,
  manage,
  hidden,
}: {
  desk: Desk;
  nav: ReactNode;
  list: ReactNode;
  children: ReactNode;
  selected: boolean;
  manage: boolean;
  hidden: boolean;
}) {
  const { layout, change, compact, single, mobile, menu, width, full } = desk;
  const focused = full && selected && !manage;
  const showRail = !focused && !compact && !layout.railHidden;
  const showList = !manage && showsInbox(desk, selected);
  const { rail, inbox } = fitColumns(layout, width, showRail, showList);
  return (
    <div className={'desk' + (focused ? ' focus-desk' : '')} hidden={hidden}>
      {!compact && (
        <aside className="desk-nav" hidden={!showRail} style={{ width: rail }}>
          {nav}
          <Divider
            label={tr('desk.sidebarWidth')}
            min={200}
            max={Math.min(360, width - 478 - (showList ? 288 : 0))}
            reset={defaults.rail}
            value={rail}
            onValue={(n) => change({ rail: n })}
          />
        </aside>
      )}
      {compact && (
        <Drawer
          open={mobile}
          onClose={() => menu(false)}
          slotProps={{ paper: { sx: { width: 'min(324px, 92vw)' } } }}
        >
          {nav}
        </Drawer>
      )}
      <main className="desk-sheet">
        <div className="desk-list" hidden={!showList} style={{ width: single ? '100%' : inbox }}>
          {list}
          {!single && (
            <Divider
              label={tr('desk.taskListWidth')}
              min={288}
              max={Math.min(520, width - rail - 478)}
              reset={defaults.inbox}
              value={inbox}
              onValue={(n) => change({ inbox: n })}
            />
          )}
        </div>
        <div className={manage ? 'desk-management' : 'desk-content'} hidden={single && showList}>
          {children}
        </div>
      </main>
    </div>
  );
}
