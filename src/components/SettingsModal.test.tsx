import { fireEvent, render } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { settings, updateSetting } from "../stores/settings";
import SettingsModal from "./SettingsModal";

describe("SettingsModal", () => {
  it("rolls back changes when the platform requests closing", () => {
    const originalDays = settings().dataDays;
    const originalTab = settings().lastSettingsTab;
    updateSetting("lastSettingsTab", "display");
    const { container, getByRole } = render(() => <SettingsModal />);
    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    if (!dialog) return;
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");

    try {
      fireEvent.click(getByRole("button", { name: "Settings" }));
      expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
      expect(dialog.getAttribute("closedby")).toBe("any");
      const range = getByRole("slider");
      fireEvent.input(range, { target: { value: "30" } });
      expect(settings().dataDays).toBe(30);

      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      expect(settings().dataDays).toBe(originalDays);
      expect(dialog.open).toBe(false);
    } finally {
      updateSetting("dataDays", originalDays);
      updateSetting("lastSettingsTab", originalTab);
    }
  });

  it("only dismisses on a complete outside pointer gesture in the fallback", () => {
    const { container, getByRole } = render(() => <SettingsModal />);
    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    if (!dialog) return;
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 10, 100, 100),
    );

    fireEvent.click(getByRole("button", { name: "Settings" }));
    fireEvent(
      dialog,
      new MouseEvent("pointerdown", {
        bubbles: true,
        clientX: 20,
        clientY: 20,
      }),
    );
    fireEvent(
      dialog,
      new MouseEvent("pointerup", { bubbles: true, clientX: 0, clientY: 0 }),
    );
    expect(dialog.open).toBe(true);
    fireEvent(
      dialog,
      new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0 }),
    );
    fireEvent(
      dialog,
      new MouseEvent("pointerup", { bubbles: true, clientX: 0, clientY: 0 }),
    );
    expect(dialog.open).toBe(false);
  });
});
