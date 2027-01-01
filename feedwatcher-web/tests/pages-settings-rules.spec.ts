import { flushPromises, mount } from "@vue/test-utils";
import axios from "axios";
import { beforeEach, describe, expect, test, vi } from "vitest";
import RulesPage from "~~/pages/settings/rules.vue";

vi.mock("axios");

const SourceItemsLayoutStub = {
  template: '<div><slot name="actions" /><slot /></div>',
};

describe("Settings rules accessibility", () => {
  beforeEach(() => {
    vi.mocked(axios.get).mockReset();
    vi.mocked(axios.put).mockReset();
    vi.mocked(axios.get).mockResolvedValue({
      data: {
        rules: {
          info: [
            {
              isRoot: true,
              autoRead: [
                { pattern: "news*", ageDays: 30 },
                { pattern: "old*", ageDays: 60 },
              ],
              autoDelete: [
                { pattern: "ads*", ageDays: 7 },
                { pattern: "spam*", ageDays: 14 },
              ],
            },
          ],
        },
      },
    } as any);
  });

  test("labels point to unique matching inputs for every rule", async () => {
    const wrapper = mount(RulesPage, {
      global: { stubs: { SourceItemsLayout: SourceItemsLayoutStub } },
    });
    await flushPromises();

    const controls = wrapper.findAll("label");
    const targets = controls.map((label) => label.attributes("for"));
    expect(targets).toEqual([
      "auto-read-pattern-0",
      "auto-read-age-0",
      "auto-read-pattern-1",
      "auto-read-age-1",
      "auto-delete-pattern-0",
      "auto-delete-age-0",
      "auto-delete-pattern-1",
      "auto-delete-age-1",
    ]);
    expect(new Set(targets).size).toBe(targets.length);
    for (const target of targets) {
      const labelled = wrapper.find(`label[for="${target}"]`);
      expect(labelled.find(`#${target}`).exists()).toBe(true);
    }
    expect(wrapper.html()).not.toContain('for="firstname"');
    wrapper.unmount();
  });
});
