import { loadBackends, type BackendDefinition } from "../core/registry.js";

export async function backends(): Promise<BackendDefinition[]> {
  return loadBackends();
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

export function formatBackendsTable(entries: BackendDefinition[]): string {
  if (entries.length === 0) {
    return "no backends found";
  }

  const header = ["ID", "NAME", "TRANSPORT", "COST", "TRAINS", "CLASSES"];
  const body = entries.map((backend) => [
    backend.id,
    backend.name,
    backend.transport,
    backend.cost_tier,
    backend.trains_on_data,
    backend.classes.join(","),
  ]);

  const widths = header.map((title, index) =>
    Math.max(title.length, ...body.map((cells) => (cells[index] ?? "").length)),
  );

  const lines = [
    header.map((title, index) => pad(title, widths[index] ?? title.length)).join("  "),
    ...body.map((cells) =>
      cells.map((cell, index) => pad(cell, widths[index] ?? cell.length)).join("  "),
    ),
  ];

  return lines.join("\n");
}
