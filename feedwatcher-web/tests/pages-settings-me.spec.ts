import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test, vi } from "vitest";
import SettingsMe from "~~/pages/settings/me.vue";
import { PreferencesService } from "~~/services/PreferencesService";

const { isAvailable } = vi.hoisted(() => ({ isAvailable: vi.fn() }));

vi.mock("axios");
vi.mock("~~/services/LoginCodes", () => ({
  LoginCodesServiceCreate: () => ({}),
  LoginCodesIsAvailable: () => isAvailable(),
}));
vi.mock("~~/components/NotificationsSettings.vue", () => ({
  default: { name: "NotificationsSettings", template: "<div />" },
}));
vi.mock(
  "@devopsplaybook.io/common-web/components/AuthorizeDeviceCard.vue",
  () => ({
    default: {
      name: "AuthorizeDeviceCard",
      props: ["service", "variant", "headingLevel"],
      template: '<div data-test="authorize-device-card" />',
    },
  }),
);

describe("Settings > Me interface size preference", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-ui-scale");
    isAvailable.mockReset();
    isAvailable.mockResolvedValue(false);
  });

  test("changing the select stores and applies the scale", async () => {
    const wrapper = mount(SettingsMe);

    const select = wrapper.find('[data-test="ui-scale-select"]');
    await select.setValue("large");

    expect(localStorage.getItem("ui_scale")).toBe("large");
    expect(document.documentElement.getAttribute("data-ui-scale")).toBe(
      "large",
    );
    wrapper.unmount();
  });

  test("the select reflects the stored preference", () => {
    localStorage.setItem("ui_scale", "compact");

    const wrapper = mount(SettingsMe);

    expect(
      (wrapper.find('[data-test="ui-scale-select"]').element as HTMLSelectElement).value,
    ).toBe("compact");
    expect(PreferencesService.getUiScale()).toBe("compact");
    wrapper.unmount();
  });
});

describe("Settings > Me authorize-device card", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-ui-scale");
    isAvailable.mockReset();
  });

  test("shows the card when the feature is available", async () => {
    isAvailable.mockResolvedValue(true);

    const wrapper = mount(SettingsMe);
    await flushPromises();

    expect(wrapper.find('[data-test="authorize-device-card"]').exists()).toBe(
      true,
    );
    wrapper.unmount();
  });

  test("hides the card when the feature is unavailable", async () => {
    isAvailable.mockResolvedValue(false);

    const wrapper = mount(SettingsMe);
    await flushPromises();

    expect(wrapper.find('[data-test="authorize-device-card"]').exists()).toBe(
      false,
    );
    wrapper.unmount();
  });
});


describe("Settings > Me theme preference", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    isAvailable.mockReset();
    isAvailable.mockResolvedValue(false);
  });

  test("supports system, light and dark and preserves system", async () => {
    const wrapper = mount(SettingsMe, {
      global: { plugins: [createPinia()] },
    });
    await flushPromises();

    const themeSelect = wrapper.find('[data-test="theme-select"]');
    expect(
      themeSelect.findAll("option").map((o) => o.attributes("value")),
    ).toEqual(["system", "light", "dark"]);
    expect((themeSelect.element as HTMLSelectElement).value).toBe("system");

    await themeSelect.setValue("dark");
    expect(localStorage.getItem("UI_THEME")).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    wrapper.unmount();

    const second = mount(SettingsMe, {
      global: { plugins: [createPinia()] },
    });
    await flushPromises();
    const secondSelect = second.find('[data-test="theme-select"]');
    expect((secondSelect.element as HTMLSelectElement).value).toBe("dark");

    await secondSelect.setValue("light");
    expect(localStorage.getItem("UI_THEME")).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    await secondSelect.setValue("system");
    expect(localStorage.getItem("UI_THEME")).toBeNull();
    second.unmount();
  });

  test("logout clears the session and routes to /login", async () => {
    const push = vi.fn();
    (globalThis as any).useRouter = () => ({ push });
    const pinia = createPinia();
    setActivePinia(pinia);
    localStorage.setItem("auth_token", "token");
    const wrapper = mount(SettingsMe, {
      global: { plugins: [pinia] },
    });
    await flushPromises();

    const logoutButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Logout"));
    await logoutButton.trigger("click");
    await flushPromises();

    expect(push).toHaveBeenCalledWith({ path: "/login" });
    expect(localStorage.getItem("auth_token")).toBeNull();
    wrapper.unmount();
  });
});
