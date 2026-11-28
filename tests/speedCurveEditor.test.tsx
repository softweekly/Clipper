import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { SpeedCurveEditor } from "../src/components/SpeedCurveEditor";
import type { SpeedPoint } from "../src/types/project";

const points: SpeedPoint[] = [
  { time: 0, speed: 1, interpolation: "linear" },
  { time: 10, speed: 1, interpolation: "linear" },
];

/** The editor is controlled, so the harness must own the point list. */
function Harness({ onChange }: { onChange: (next: SpeedPoint[]) => void }) {
  const [current, setCurrent] = useState<SpeedPoint[]>(points);
  return (
    <SpeedCurveEditor
      clipId="clip-1"
      points={current}
      duration={10}
      playheadTime={2.5}
      onChange={(next) => {
        setCurrent(next);
        onChange(next);
      }}
    />
  );
}

/** jsdom has no layout, so give the SVG a real box for coordinate maths. */
function mountEditor(onChange = jest.fn()) {
  const view = render(<Harness onChange={onChange} />);
  const svg = view.container.querySelector("svg")!;
  svg.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 300,
      height: 110,
      right: 300,
      bottom: 110,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  return { ...view, svg, onChange };
}

describe("SpeedCurveEditor", () => {
  it("draws a control point per keyframe", () => {
    const { container } = mountEditor();
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("draws a path for the curve", () => {
    const { container } = mountEditor();
    const path = container.querySelector("path");
    expect(path?.getAttribute("d")).toMatch(/^M/);
    // A curve sampled across the clip has many points.
    expect(path!.getAttribute("d")!.split("L").length).toBeGreaterThan(10);
  });

  it("adds a point where the graph is double-clicked", () => {
    const { svg, onChange } = mountEditor();
    // Middle of the graph, a third of the way down (above 1×).
    fireEvent.doubleClick(svg, { clientX: 150, clientY: 30 });

    expect(onChange).toHaveBeenCalledTimes(1);
    const next: SpeedPoint[] = onChange.mock.calls[0][0];
    expect(next).toHaveLength(3);
    // Halfway along the clip.
    const inserted = next.find((point) => Math.abs(point.time - 5) < 0.2)!;
    expect(inserted).toBeDefined();
    // Y is logarithmic, so a point near the top is faster than 1×.
    expect(inserted.speed).toBeGreaterThan(1);
  });

  it("keeps the endpoints when a point is added", () => {
    const { svg, onChange } = mountEditor();
    fireEvent.doubleClick(svg, { clientX: 150, clientY: 30 });
    const next: SpeedPoint[] = onChange.mock.calls[0][0];
    expect(next[0].time).toBe(0);
    expect(next[next.length - 1].time).toBe(10);
  });

  it("shows the clip duration and point count", () => {
    mountEditor();
    expect(screen.getByText(/10\.00s · 2 pts/)).toBeTruthy();
  });

  it("offers interpolation choices once a point is selected", () => {
    const { svg, container } = mountEditor();
    fireEvent.doubleClick(svg, { clientX: 150, clientY: 30 });
    // The double-click selects the inserted point, so its controls appear.
    const select = container.querySelector("select");
    expect(select).not.toBeNull();
    expect(screen.getByText("Interpolation")).toBeTruthy();
  });

  it("reports a changed interpolation through onChange", () => {
    const { svg, container, onChange } = mountEditor();
    fireEvent.doubleClick(svg, { clientX: 150, clientY: 30 });
    const select = container.querySelector("select")!;
    fireEvent.change(select, { target: { value: "hold" } });
    const last: SpeedPoint[] = onChange.mock.calls.at(-1)![0];
    expect(last.some((point) => point.interpolation === "hold")).toBe(true);
  });
});
