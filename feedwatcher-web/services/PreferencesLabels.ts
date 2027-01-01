const PREFERENCES_LABELS_DISPLAY = "preferences_labels_display";

export class PreferencesLabels {
  //
  public static isCollapsed(label: string): boolean {
    const preferences = JSON.parse(localStorage.getItem(PREFERENCES_LABELS_DISPLAY) as string) || [];
    const found = Array.isArray(preferences)
      ? preferences.find((entry: any) => entry?.label === label)
      : undefined;
    return (found || { label, isCollapsed: false }).isCollapsed;
  }

  public static toggleCollapsed(label: string): void {
    const preferences = JSON.parse(localStorage.getItem(PREFERENCES_LABELS_DISPLAY) as string) || [];
    let labelPreferences = Array.isArray(preferences)
      ? preferences.find((entry: any) => entry?.label === label)
      : undefined;
    if (!labelPreferences) {
      labelPreferences = { label, isCollapsed: false };
      preferences.push(labelPreferences);
    }
    labelPreferences.isCollapsed = !labelPreferences.isCollapsed;
    localStorage.setItem(PREFERENCES_LABELS_DISPLAY, JSON.stringify(preferences));
  }
}
