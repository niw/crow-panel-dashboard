import ImageIcon from "lucide-react/icons/image";
import Pencil from "lucide-react/icons/pencil";
import Trash2 from "lucide-react/icons/trash-2";
import { updateWidgetImage, useWidget } from "../api.ts";
import { ImageEditor } from "../components/ImageEditor.tsx";
import { PageMenu } from "../components/ItemActions.tsx";
import { PageContent, PageError, PageHeader, PageLoading } from "../components/PageHeader.tsx";
import { PageColumn, PageSection } from "../components/PageSection.tsx";
import { confirmDeletingWidgetImage, renameWidgetImage } from "../components/WidgetImages.tsx";
import { navigate, useParams } from "../router.tsx";

// An image of a widget, such as an icon, which its script draws by its name.
export function WidgetImagePage() {
	const { widgetId = "", imageId = "" } = useParams();
	const { data: widget, error } = useWidget(widgetId);
	const image = widget?.images.find((candidate) => candidate.id === imageId);
	const editPath = `/widgets/${widgetId}/edit`;

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader
				icon={ImageIcon}
				back={editPath}
				title={image === undefined ? "Image" : `${widget?.name ?? ""}: images.${image.name}`}
			>
				{widget === undefined || image === undefined ? null : (
					<PageMenu label={`Actions for ${image.name}`}>
						{() => (
							<>
								<li>
									<button type="button" onClick={() => void renameWidgetImage(widget, image)}>
										<Pencil className="size-4" />
										Rename
									</button>
								</li>
								<li>
									<button
										type="button"
										className="text-error"
										onClick={async () => {
											if (await confirmDeletingWidgetImage(widget, image)) {
												navigate(editPath, { replace: true });
											}
										}}
									>
										<Trash2 className="size-4" />
										Delete
									</button>
								</li>
							</>
						)}
					</PageMenu>
				)}
			</PageHeader>
			{error !== undefined || (widget !== undefined && image === undefined) ? (
				<PageError>This image does not exist.</PageError>
			) : widget === undefined || image === undefined ? (
				<PageLoading message="Loading the image" />
			) : (
				<PageContent>
					<PageColumn>
						<ImageEditor
							image={image}
							onSave={async (pixels) => {
								await updateWidgetImage(widget.id, image.id, pixels);
							}}
						/>
						<PageSection title="Use in the widget">
							<pre className="overflow-x-auto rounded-box bg-base-200 p-3 font-mono text-xs">
								{`draw.image(images.${image.name}, x, y)`}
							</pre>
						</PageSection>
					</PageColumn>
				</PageContent>
			)}
		</div>
	);
}
