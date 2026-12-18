import type { WidgetDefinition } from "./widget-definition.ts";

// The script of a new custom widget, which shows how to declare a parameter and draw.
export const TEMPLATE_SCRIPT = `-- How often the widget is drawn again, in seconds, and the parameters that each slot sets, which render
-- gets in settings.
widget = {
  update = 60,
  parameters = {
    { name = "label", type = "string", label = "Label", default = "Now" },
  },
}

-- render(slot, time, settings, data) draws the widget in its slot.
-- slot: {x, y, width, height}, time: {year, month, day, hour, minute, second, weekday}.
function render(slot, time, settings)
  local text = string.format("%02d:%02d", time.hour, time.minute)
  local center = slot.x + slot.width // 2
  local baseline = slot.y + (slot.height + draw.cap_height("large")) // 2
  draw.text("large", center, baseline, text, "center")
  draw.text("small", center, baseline + draw.line_height("small") + 8, settings.label, "center")
end
`;

// The definition that the template's script declares.
export const TEMPLATE_DEFINITION: WidgetDefinition = {
	update: 60,
	parameters: [{ name: "label", type: "string", label: "Label", default: "Now", maxLength: 500 }],
	data: [],
};
