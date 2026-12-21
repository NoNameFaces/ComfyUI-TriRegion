// Area 0/1/2 = send/context/edit. Area 3 = local colour selection.
// The last tool is a UI preference, so it never invalidates the execution cache.
const tools = new Set(["rect", "lasso", "poly", "brush", "erase"]);
const names = ["send", "context", "edit", "color"];
const memory = new Map();
const key = (i) => "TriRegion.tool.v1." + names[i];

export function lastTool(i) {
  let tool = memory.get(i);
  try {
    tool = localStorage.getItem(key(i)) || tool;
  } catch {}
  return tools.has(tool) ? tool : i === 0 ? "rect" : "lasso";
}
export function rememberTool(i, tool) {
  if (!tools.has(tool)) return;
  memory.set(i, tool);
  try {
    localStorage.setItem(key(i), tool);
  } catch {}
}
