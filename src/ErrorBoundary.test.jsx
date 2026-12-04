import { describe, expect, it } from "vitest";
import ErrorBoundary from "./ErrorBoundary.jsx";

describe("ErrorBoundary", () => {
  it("shows a way out after a render error, and the page otherwise", () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const ok = new ErrorBoundary({ children: "page" });
    expect(ok.render()).toBe("page");
    const broken = new ErrorBoundary({ children: "page" });
    broken.state = { failed: true };
    const text = JSON.stringify(broken.render());
    expect(text).toContain("Something went wrong");
    expect(text).toContain("Reload");
  });
});
