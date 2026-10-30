import type React from "react";
import { useRef } from "react";

interface SplitterProps {
  /** `vertical` drags left/right (a column edge); `horizontal` drags up/down. */
  orientation: "vertical" | "horizontal";
  /** Called with the pointer movement since the last event, in pixels. */
  onResize: (delta: number) => void;
  testId?: string;
  label: string;
}

/**
 * A draggable divider between panels.
 *
 * Pointer capture keeps the drag alive when the cursor moves over the preview or
 * another panel, which a plain mouse-move handler on the divider would not.
 */
export const Splitter: React.FC<SplitterProps> = ({
  orientation,
  onResize,
  testId,
  label,
}) => {
  const dragging = useRef(false);
  const lastPosition = useRef(0);

  const axisOf = (event: React.PointerEvent) =>
    orientation === "vertical" ? event.clientX : event.clientY;

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      data-testid={testId}
      title={label}
      onPointerDown={(event) => {
        dragging.current = true;
        lastPosition.current = axisOf(event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!dragging.current) return;
        const position = axisOf(event);
        const delta = position - lastPosition.current;
        lastPosition.current = position;
        if (delta !== 0) onResize(delta);
      }}
      onPointerUp={(event) => {
        dragging.current = false;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
      className={
        orientation === "vertical"
          ? "w-1 flex-shrink-0 cursor-col-resize bg-[#1a1a1a] hover:bg-[#3a7a9a] transition-colors"
          : "h-1 flex-shrink-0 cursor-row-resize bg-[#1a1a1a] hover:bg-[#3a7a9a] transition-colors"
      }
    />
  );
};
