import { fireEvent, render, screen } from "@testing-library/react";
import { MotionGraphicDialog, controlKind, initialValues } from "../src/components/MotionGraphicDialog";
import type { MotionGraphicTemplate } from "../src/services/api";

const template: MotionGraphicTemplate = {
  id: "resolve:04-lower-third-01",
  label: "Lower Third 01",
  description: "04. Lower Thirds · fade · Poppins",
  category: "04. Lower Thirds",
  defaultDuration: 4,
  preview: "/resolve-previews/04-lower-third-01.png",
  defaultBackground: "#00ff00",
  blendMode: "normal",
  variables: [
    { name: "text", label: "Text", defaultValue: "The Power of Habit", kind: "text" },
    { name: "accent", label: "Accent colour", defaultValue: "#ffffff", kind: "color" },
    { name: "text_color", label: "Text colour", defaultValue: "#ffffff", kind: "color" },
    { name: "background", label: "Accent bar", defaultValue: "1", kind: "number" },
  ],
};

function renderDialog(overrides: Partial<React.ComponentProps<typeof MotionGraphicDialog>> = {}) {
  const onSubmit = jest.fn();
  const onClose = jest.fn();
  render(
    <MotionGraphicDialog
      isOpen
      template={template}
      busy={false}
      onClose={onClose}
      onSubmit={onSubmit}
      {...overrides}
    />,
  );
  return { onSubmit, onClose };
}

describe("initialValues", () => {
  it("seeds every variable from its declared default", () => {
    expect(initialValues(template)).toEqual({
      text: "The Power of Habit",
      accent: "#ffffff",
      text_color: "#ffffff",
      background: "1",
    });
  });
});

describe("controlKind", () => {
  it("maps variable kinds to controls, with `background` as a toggle", () => {
    expect(controlKind({ name: "text", label: "T", defaultValue: "", kind: "text" })).toBe("text");
    expect(controlKind({ name: "accent", label: "A", defaultValue: "#fff", kind: "color" })).toBe(
      "color",
    );
    expect(controlKind({ name: "value", label: "V", defaultValue: "1", kind: "number" })).toBe(
      "number",
    );
    expect(controlKind({ name: "background", label: "B", defaultValue: "1", kind: "number" })).toBe(
      "toggle",
    );
  });
});

describe("MotionGraphicDialog", () => {
  it("renders one control per variable", () => {
    renderDialog();
    expect(screen.getByTestId("motion-graphic-dialog")).not.toBeNull();
    expect((screen.getByTestId("mg-var-text") as HTMLInputElement).value).toBe(
      "The Power of Habit",
    );
    expect((screen.getByTestId("mg-var-accent") as HTMLInputElement).value).toBe("#ffffff");
    expect((screen.getByTestId("mg-var-background") as HTMLInputElement).checked).toBe(true);
  });

  it("submits the edited values", () => {
    const { onSubmit } = renderDialog();
    fireEvent.change(screen.getByTestId("mg-var-text"), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.click(screen.getByTestId("mg-var-background"));
    fireEvent.click(screen.getByTestId("mg-render"));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      text: "Ada Lovelace",
      background: "0",
    });
  });

  it("shows a render error and keeps the dialog open", () => {
    const { onSubmit } = renderDialog({ error: "HyperFrames could not render" });
    expect(screen.getByTestId("mg-error").textContent).toContain("HyperFrames could not render");
    fireEvent.click(screen.getByTestId("mg-render"));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("disables editing and rendering while busy", () => {
    const { onSubmit } = renderDialog({ busy: true });
    expect((screen.getByTestId("mg-var-text") as HTMLInputElement).disabled).toBe(true);
    const button = screen.getByTestId("mg-render");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("closes from the cancel button", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByText("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when closed", () => {
    renderDialog({ isOpen: false });
    expect(screen.queryByTestId("motion-graphic-dialog")).toBeNull();
  });
});
