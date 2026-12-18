import { useId } from "react";
import type { Widget } from "../../../shared/api.ts";
import { EMPTY_WIDGET_ID, emptyWidgetConfig, type WidgetConfig } from "../../../shared/config.ts";
import { resolveSettings } from "../../../shared/widget-definition.ts";
import { ParameterField } from "./ParameterField.tsx";

interface Props {
	title: string;
	widget: WidgetConfig;
	// The widgets to choose from.
	widgets: readonly Widget[];
	onChange: (widget: WidgetConfig) => void;
}

// The widget of a slot and the values of its parameters, which come from the widget's definition.
export function WidgetEditor({ title, widget, widgets, onChange }: Props) {
	const id = useId();
	const chosen = widgets.find((candidate) => candidate.id === widget.widgetId);
	const isMissing = widget.widgetId !== EMPTY_WIDGET_ID && chosen === undefined;
	const settings = chosen === undefined ? {} : resolveSettings(chosen.definition, widget.settings);
	return (
		<fieldset className="fieldset rounded-box border border-base-300 p-4">
			<legend className="fieldset-legend">{title}</legend>
			<select
				className="select w-full"
				value={widget.widgetId}
				onChange={(event) =>
					onChange(
						event.target.value === EMPTY_WIDGET_ID
							? emptyWidgetConfig()
							: { widgetId: event.target.value, settings: {} },
					)
				}
				aria-label={`${title} widget`}
			>
				<option value={EMPTY_WIDGET_ID}>Empty</option>
				{widgets.map((candidate) => (
					<option key={candidate.id} value={candidate.id}>
						{candidate.name}
					</option>
				))}
				{isMissing ? (
					<option value={widget.widgetId} disabled>
						Deleted widget
					</option>
				) : null}
			</select>
			{isMissing ? (
				<p className="label whitespace-normal text-warning">The widget no longer exists. Choose another one.</p>
			) : null}
			{chosen?.definition.parameters.map((parameter) => (
				<ParameterField
					key={parameter.name}
					id={`${id}-${parameter.name}`}
					parameter={parameter}
					value={settings[parameter.name] ?? ""}
					onChange={(value) => onChange({ ...widget, settings: { ...settings, [parameter.name]: value } })}
				/>
			))}
		</fieldset>
	);
}
