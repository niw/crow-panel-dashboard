import ImageIcon from "lucide-react/icons/image";
import { updateImage, useImage } from "../api.ts";
import { ImageEditor } from "../components/ImageEditor.tsx";
import { confirmDeletingImage, copyImage, ImageMenuItems, renameImage } from "../components/ImageMenuItems.tsx";
import { PageMenu } from "../components/ItemActions.tsx";
import { PageContent, PageError, PageHeader, PageLoading } from "../components/PageHeader.tsx";
import { PageColumn, PageSection } from "../components/PageSection.tsx";
import { navigate, useParams } from "../router.tsx";

// How a widget draws the image.
function UsageSection() {
	return (
		<PageSection title="Use in a widget">
			<p className="text-sm text-base-content/70">
				A widget takes an image with a parameter of the <code>image</code> type, which each slot sets to one of the
				images, and draws it with <code>draw.image</code>. The ink is drawn in the color, black by default, and the rest
				is left as it is.
			</p>
			<pre className="overflow-x-auto rounded-box bg-base-200 p-3 font-mono text-xs">
				{`widget = {
  parameters = {
    { name = "picture", type = "image", label = "Picture" },
  },
}

function render(slot, time, settings)
  local size = draw.image_size(settings.picture)
  if size then
    draw.image(settings.picture, slot.x + (slot.width - size.width) // 2,
      slot.y + (slot.height - size.height) // 2)
  end
end`}
			</pre>
		</PageSection>
	);
}

export function ImagePage() {
	const { imageId = "" } = useParams();
	const { data: image, error } = useImage(imageId);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={ImageIcon} back="/images" title={image?.name ?? "Image"}>
				{image === undefined ? null : (
					<PageMenu label={`Actions for ${image.name}`}>
						{(actions) => (
							<ImageMenuItems
								onCopy={() => void copyImage(image, actions)}
								onRename={() => void renameImage(image, actions)}
								onDelete={async () => {
									if (await confirmDeletingImage(image, actions)) {
										navigate("/images", { replace: true });
									}
								}}
							/>
						)}
					</PageMenu>
				)}
			</PageHeader>
			{error !== undefined ? (
				<PageError>This image does not exist.</PageError>
			) : image === undefined ? (
				<PageLoading message="Loading the image" />
			) : (
				<PageContent>
					<PageColumn>
						<ImageEditor
							image={image}
							onSave={async (pixels) => {
								await updateImage(image.id, pixels);
							}}
						/>
						<UsageSection />
					</PageColumn>
				</PageContent>
			)}
		</div>
	);
}
