import { describe, expect, it } from "vitest";
import { hasNewerPage } from "../../../phone/panel/src/fresh-page";

const page = (name: string) => `<script type="module" src="/assets/index-${name}.js"></script>`;

describe("phone panel page", () => {
  it("reloads only when another page was published", () => {
    expect(hasNewerPage(page("abc-1_X"), page("def2"))).toBe(true);
    expect(hasNewerPage(page("abc-1_X"), page("abc-1_X"))).toBe(false);
  });

  it("stays put when the answer is not the panel", () => {
    expect(hasNewerPage(page("abc"), "<h1>Sem conexão</h1>")).toBe(false);
  });
});
