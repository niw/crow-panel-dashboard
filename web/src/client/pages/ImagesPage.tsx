import Image from "lucide-react/icons/image";
import Plus from "lucide-react/icons/plus";
import { useTransition } from "react";
import { MAX_BITMAP_NAME_LENGTH } from "../../../shared/api.ts";
import { createImage, errorMessage } from "../api.ts";
import { askText } from "../components/Dialogs.tsx";
import { ImageList } from "../components/ImageList.tsx";
import { PageContent, PageHeader } from "../components/PageHeader.tsx";
import { PageColumn } from "../components/PageSection.tsx";
import { navigate } from "../router.tsx";
import { showError } from "../toasts.ts";

// Asks for a name, creates a blank image, and opens it.
function NewImageButton() {
	const [isPending, startTransition] = useTransition();
	// NOTE: The name is asked for outside the transition. A dialog that a transition waits for would not open, since
	// React holds the transition's updates until it ends.
	const create = async () => {
		const name = await askText({
			title: "New image",
			confirmLabel: "Create",
			maxLength: MAX_BITMAP_NAME_LENGTH,
		});
		if (name === null) return;
		startTransition(async () => {
			try {
				const image = await createImage(name);
				navigate(`/images/${image.id}`);
			} catch (error) {
				showError(errorMessage(error));
			}
		});
	};
	return (
		<button type="button" className="btn btn-sm" disabled={isPending} onClick={() => void create()}>
			<Plus className="size-4" />
			New image
		</button>
	);
}

export function ImagesPage() {
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={Image} title="Images">
				<NewImageButton />
			</PageHeader>
			<PageContent>
				<PageColumn>
					<ImageList />
				</PageColumn>
			</PageContent>
		</div>
	);
}
