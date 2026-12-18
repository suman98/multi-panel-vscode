import { memo, useCallback, useRef } from "react";

interface Props {
  /** current width of the pane to the left of this handle */
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

const KEY_STEP = 16;

/** Drag handle between the sidebar and the main panel. */
export const Resizer = memo(function Resizer({
  width,
  min,
  max,
  onResize,
  onDragStart,
  onDragEnd,
}: Props) {
  const start = useRef({ x: 0, w: 0 });

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      start.current = { x: e.clientX, w: width };
      onDragStart();
      document.body.classList.add("resizing");

      // pointermove fires far more often than the screen refreshes; coalesce
      // to one width commit per frame so React renders at most once per paint.
      let frame = 0;
      let pending = width;
      const move = (ev: PointerEvent) => {
        pending = Math.min(max, Math.max(min, start.current.w + (ev.clientX - start.current.x)));
        if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            onResize(pending);
          });
        }
      };
      const up = () => {
        if (frame) cancelAnimationFrame(frame);
        onResize(pending);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        document.body.classList.remove("resizing");
        onDragEnd();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
    [width, min, max, onResize, onDragStart, onDragEnd],
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP * 3 : KEY_STEP;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = width - step;
    else if (e.key === "ArrowRight") next = width + step;
    else if (e.key === "Home") next = min;
    else if (e.key === "End") next = max;
    if (next === null) return;
    e.preventDefault();
    onResize(Math.min(max, Math.max(min, next)));
  };

  return (
    <div
      className="resizer"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onResize(min)}
      title="Drag to resize · double-click to collapse to minimum"
    />
  );
});
