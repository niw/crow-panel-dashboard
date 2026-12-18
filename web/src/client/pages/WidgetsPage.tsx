import Puzzle from "lucide-react/icons/puzzle";
import Upload from "lucide-react/icons/upload";
import { useRef, useTransition } from "react";
import { errorMessage } from "../api.ts";
import { PageContent, PageHeader } from "../components/PageHeader.tsx";
import { PageColumn } from "../components/PageSection.tsx";
import { WidgetList } from "../components/WidgetList.tsx";
import { navigate } from "../router.tsx";
import { showError, showToast } from "../toasts.ts";
import { importWidget } from "../widget-file.ts";

// Creates a widget from a file that a widget's Export saved, and opens it.
function ImportWidgetButton() {
	const fileRef = useRef<HTMLInputElement>(null);
	const [isPending, startTransition] = useTransition();
	const startImport = (file: File) => {
		startTransition(async () => {
			try {
				const widget = await importWidget(file);
				showToast("success", `Imported ${widget.name}`);
				navigate(`/widgets/${widget.id}`);
			} catch (error) {
				showError(errorMessage(error));
			}
		});
	};
	return (
		<>
			<button type="button" className="btn btn-sm" disabled={isPending} onClick={() => fileRef.current?.click()}>
				<Upload className="size-4" />
				Import
			</button>
			<input
				ref={fileRef}
				type="file"
				accept="application/json,.json"
				className="hidden"
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file !== undefined) {
						startImport(file);
					}
				}}
			/>
		</>
	);
}

export function WidgetsPage() {
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={Puzzle} title="Widgets">
				<ImportWidgetButton />
			</PageHeader>
			<PageContent>
				<PageColumn>
					<WidgetList />
				</PageColumn>
			</PageContent>
		</div>
	);
}
