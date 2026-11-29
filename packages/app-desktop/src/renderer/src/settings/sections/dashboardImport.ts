import type { DashboardImportChoices, DashboardImportPreview } from "../../types.js";

/** The widgets whose code would be written with these choices: any means the notice must be accepted. */
export function widgetsToInstall(preview: DashboardImportPreview, choices: DashboardImportChoices): string[] {
  return preview.plugins
    .filter((p) => !p.rejected && (p.status === "new" || (p.status === "different" && choices.plugins[p.id] === "theirs")))
    .map((p) => p.id);
}

/** Whether applying would change anything at all. */
export function changesSomething(preview: DashboardImportPreview, choices: DashboardImportChoices): boolean {
  return (
    widgetsToInstall(preview, choices).length > 0 ||
    preview.instances.some((i) => !i.missingPlugin && (i.status === "new" || (i.status === "different" && choices.instances[i.instanceId] === "theirs")))
  );
}
