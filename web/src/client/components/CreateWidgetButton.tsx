import Plus from "lucide-react/icons/plus";
import { useActionState, useRef } from "react";
import { MAX_WIDGET_NAME_LENGTH } from "../../../shared/api.ts";
import { findWidgetTemplate, WIDGET_TEMPLATES } from "../../../shared/widget-templates.ts";
import { createWidget, errorMessage } from "../api.ts";
import { navigate } from "../router.tsx";
import { createWidgetFromFile } from "../widget-file.ts";

// The choice of the template that the server gives a new widget, which shows how to declare a parameter and draw.
const STARTER_TEMPLATE_ID = "";

interface FormState {
	error: string | null;
}

// The sidebar's button that creates a widget from a template with a name, and opens it to edit.
export function CreateWidgetButton({ expandedOnly = "" }: { expandedOnly?: string }) {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const [state, action, isPending] = useActionState(
		async (_state: FormState, form: FormData): Promise<FormState> => {
			try {
				const name = String(form.get("name") ?? "");
				const template = findWidgetTemplate(String(form.get("template") ?? STARTER_TEMPLATE_ID));
				const widget =
					template === undefined ? await createWidget(name) : await createWidgetFromFile(template.file, name);
				dialogRef.current?.close();
				navigate(`/widgets/${widget.id}/edit`);
				return { error: null };
			} catch (error) {
				return { error: errorMessage(error) };
			}
		},
		{ error: null },
	);

	return (
		<>
			<button
				type="button"
				className="btn btn-soft btn-primary btn-sm w-full flex-nowrap justify-start px-4"
				title="Create widget"
				onClick={() => dialogRef.current?.showModal()}
			>
				<Plus className="size-4 shrink-0" />
				<span className={`min-w-0 truncate ${expandedOnly}`}>Create widget</span>
			</button>
			<dialog ref={dialogRef} className="modal" onClose={() => formRef.current?.reset()}>
				<div className="modal-box">
					<h3 className="text-lg font-bold">Create a widget</h3>
					<form ref={formRef} action={action} className="mt-4 flex flex-col gap-2">
						<fieldset className="fieldset">
							<legend className="fieldset-legend">Name</legend>
							<input
								name="name"
								className="input w-full"
								maxLength={MAX_WIDGET_NAME_LENGTH}
								placeholder="Next train"
								required
							/>
						</fieldset>
						<fieldset className="fieldset">
							<legend className="fieldset-legend">Template</legend>
							<select name="template" className="select w-full" defaultValue={STARTER_TEMPLATE_ID}>
								<option value={STARTER_TEMPLATE_ID}>Starter</option>
								{WIDGET_TEMPLATES.map((template) => (
									<option key={template.id} value={template.id}>
										{template.file.name}
									</option>
								))}
							</select>
							<p className="label whitespace-normal">
								The widget starts from the template. Write it with the agent, or change its script by hand.
							</p>
						</fieldset>
						{state.error === null ? null : <p className="text-sm text-error">{state.error}</p>}
						<div className="modal-action">
							<button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
								Cancel
							</button>
							<button type="submit" className="btn btn-primary" disabled={isPending}>
								<Plus className="size-4" />
								Create
							</button>
						</div>
					</form>
				</div>
				<form method="dialog" className="modal-backdrop">
					<button type="submit">Close</button>
				</form>
			</dialog>
		</>
	);
}
