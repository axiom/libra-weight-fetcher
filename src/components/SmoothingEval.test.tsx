import { fireEvent, render, within } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { deletePreset, getPresets } from "../stores/evalStore";
import SmoothingEval from "./SmoothingEval";

vi.mock("echarts-solid", () => ({ EChartsAutoSize: () => null }));

describe("SmoothingEval preset dialog", () => {
  it("opens a named dialog and saves a labeled preset", () => {
    const { container, getAllByRole } = render(() => <SmoothingEval />);
    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    if (!dialog) return;
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => {
      dialog.removeAttribute("open");
      fireEvent(dialog, new Event("close"));
    };

    fireEvent.click(getAllByRole("button", { name: "Save" })[0]);
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    const input = within(dialog).getByLabelText("Preset name");
    fireEvent.input(input, { target: { value: "Test preset" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    const saved = getPresets().find((preset) => preset.name === "Test preset");
    try {
      expect(saved).toBeDefined();
      expect(dialog.open).toBe(false);
    } finally {
      if (saved) deletePreset(saved.createdAt);
    }
  });
});
