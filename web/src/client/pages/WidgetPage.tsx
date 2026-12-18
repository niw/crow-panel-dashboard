import Pencil from "lucide-react/icons/pencil";
import { EMPTY_WIDGET_ID } from "../../../shared/config.ts";
import { useAllDevices, useWidget } from "../api.ts";
import { PageContent, PageError, PageLoading } from "../components/PageHeader.tsx";
import { PageColumn, PageSection } from "../components/PageSection.tsx";
import { WidgetHeader } from "../components/WidgetHeader.tsx";
import { WidgetGallery } from "../components/WidgetPreview.tsx";
import { Link, useParams } from "../router.tsx";

// The devices that show the widget in a slot.
function UsedBySection({ widgetId }: { widgetId: string }) {
	const { data: page } = useAllDevices();
	const devices = (page?.items ?? []).filter((device) =>
		device.config.widgets.some((widget) => widget.widgetId !== EMPTY_WIDGET_ID && widget.widgetId === widgetId),
	);
	return (
		<PageSection title="Devices">
			{page === undefined ? (
				<span className="loading loading-spinner loading-sm" role="status" aria-label="Loading" />
			) : devices.length === 0 ? (
				<p className="text-sm text-base-content/60">
					No device shows this widget. Choose it for a slot on a device's page.
				</p>
			) : (
				<ul className="flex flex-col gap-1 text-sm">
					{devices.map((device) => (
						<li key={device.id}>
							<Link to={`/devices/${device.id}`} className="link">
								{device.name}
							</Link>
						</li>
					))}
				</ul>
			)}
		</PageSection>
	);
}

// What a widget looks like in every size of slot, with values of its parameters to try, and the devices that show it,
// with a link to edit it.
export function WidgetPage() {
	const { widgetId = "" } = useParams();
	const { data: widget, error } = useWidget(widgetId);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<WidgetHeader widget={widget} back="/widgets">
				{widget === undefined ? null : (
					<Link to={`/widgets/${widget.id}/edit`} className="btn btn-sm">
						<Pencil className="size-4" />
						Edit
					</Link>
				)}
			</WidgetHeader>
			{error !== undefined ? (
				<PageError>This widget does not exist.</PageError>
			) : widget === undefined ? (
				<PageLoading message="Loading the widget" />
			) : (
				<PageContent>
					<PageColumn wide>
						<PageSection title="Preview">
							<WidgetGallery script={widget.script} definition={widget.definition} images={widget.images} />
						</PageSection>
						<UsedBySection widgetId={widget.id} />
					</PageColumn>
				</PageContent>
			)}
		</div>
	);
}
