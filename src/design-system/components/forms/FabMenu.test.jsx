import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { FabMenu } from "./FabMenu.jsx";

// Regression test for a bug where tapping outside an open FabMenu did
// nothing (only Escape closed it): focus-trap-react's default
// allowOutsideClick (false) preventDefault+stops propagation on any click
// outside the trapped element, which ate the click before the scrim's own
// onClick handler ever saw it — the same bug already fixed for Sheet.jsx.
describe("FabMenu", () => {
  it("closes when the scrim is clicked outside the menu", () => {
    const onClick = vi.fn();
    const { getByLabelText, getByRole, container } = render(
      <FabMenu label="Legg til" actions={[{ icon: "plus", label: "Legg til vare", onClick }]} />
    );

    fireEvent.click(getByLabelText("Legg til"));
    const action = getByRole("menuitem", { name: "Legg til vare" });
    expect(action.tabIndex).toBe(0);

    const scrim = container.firstChild;
    fireEvent.click(scrim);

    expect(action.tabIndex).toBe(-1);
  });

  // Hick's law: more than primaryCount + 1 actions fold behind "More".
  it("folds extra actions behind More, and reveals them on tap", () => {
    const acts = ["A", "B", "C", "D", "E"].map((label) => ({ icon: "plus", label, onClick: vi.fn() }));
    const { getByLabelText, queryByRole, getByRole } = render(
      <FabMenu label="Open" actions={acts} primaryCount={3} moreLabel="More" />
    );
    fireEvent.click(getByLabelText("Open"));
    expect(queryByRole("menuitem", { name: "C" })).not.toBeNull();
    expect(queryByRole("menuitem", { name: "D" })).toBeNull();
    fireEvent.click(getByRole("menuitem", { name: "More" }));
    expect(queryByRole("menuitem", { name: "More" })).toBeNull();
    fireEvent.click(getByRole("menuitem", { name: "E" }));
    expect(acts[4].onClick).toHaveBeenCalled();
  });

  it("shows everything when only one action would be hidden", () => {
    const acts = ["A", "B", "C", "D"].map((label) => ({ icon: "plus", label, onClick: vi.fn() }));
    const { getByLabelText, queryByRole } = render(<FabMenu label="Open" actions={acts} primaryCount={3} />);
    fireEvent.click(getByLabelText("Open"));
    expect(queryByRole("menuitem", { name: "D" })).not.toBeNull();
    expect(queryByRole("menuitem", { name: "More" })).toBeNull();
  });
});
