import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { belongsToInputMethod } from "../input-method.ts";

interface ConfirmOptions {
	title: string;
	// What the action does, such as what it deletes or where a reply goes.
	message?: ReactNode;
	confirmLabel: string;
	// Styles the confirm button as destructive.
	danger?: boolean;
}

interface ChoiceOptions<Value extends string> {
	title: string;
	message?: ReactNode;
	// The answers besides cancelling, the first of which is the main one.
	choices: { value: Value; label: string }[];
	cancelLabel?: string;
}

// What a field's own input takes from the form, such as one that suggests values as the user types.
export interface FieldInputProps {
	id: string;
	value: string;
	onChange: (value: string) => void;
	// What assistive technology calls the field, when nothing labels it.
	label?: string;
	placeholder?: string;
	inputRef?: RefObject<HTMLInputElement | null>;
}

interface FormField {
	name: string;
	// Absent for a form of one field, whose title says what it asks.
	label?: string;
	initialValue?: string;
	placeholder?: string;
	// What the field is for, below it.
	note?: string;
	// Whether the form can be sent without it.
	optional?: boolean;
	maxLength?: number;
	// Selects a file name without its extension, so that typing replaces only the name. Otherwise the whole text
	// is selected.
	selectFileName?: boolean;
	// The values that the field picks one of, the first unless it has an initial value.
	choices?: { value: string; label: string }[];
	// Whether the field takes several lines, such as a message.
	multiline?: boolean;
	// Whether the field takes several values, which its value lists one a line.
	multiple?: boolean;
	// The field's own input in place of a line of text, such as one that suggests values.
	render?: (props: FieldInputProps) => ReactNode;
}

type TextOptions = Omit<FormField, "name" | "label" | "choices"> & {
	title: string;
	confirmLabel: string;
};

interface FormOptions {
	title: string;
	confirmLabel: string;
	fields: FormField[];
}

type FieldElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

type DialogRequest =
	| { kind: "confirm"; options: ConfirmOptions; resolve: (confirmed: boolean) => void }
	| { kind: "choice"; options: ChoiceOptions<string>; resolve: (value: string | null) => void }
	| { kind: "form"; options: FormOptions; resolve: (values: Record<string, string> | null) => void };

const TEXT_FIELD = "text";

let showDialog: ((request: DialogRequest) => void) | null = null;

// Asks the user to confirm in the app's own dialog. Resolves false when they cancel.
export function askConfirm(options: ConfirmOptions): Promise<boolean> {
	return new Promise((resolve) => {
		if (showDialog === null) resolve(false);
		else showDialog({ kind: "confirm", options, resolve });
	});
}

// Asks the user to pick one of several answers in the app's own dialog. Resolves null when they cancel.
export function askChoice<Value extends string>(options: ChoiceOptions<Value>): Promise<Value | null> {
	return new Promise((resolve) => {
		if (showDialog === null) resolve(null);
		else showDialog({ kind: "choice", options, resolve: resolve as (value: string | null) => void });
	});
}

// Asks the user for a line of text, such as a name, or several lines, in the app's own dialog, trimmed. Resolves null
// when they cancel.
export async function askText({ title, confirmLabel, ...field }: TextOptions): Promise<string | null> {
	const values = await askForm({ title, confirmLabel, fields: [{ name: TEXT_FIELD, ...field }] });
	return values?.[TEXT_FIELD] ?? null;
}

// Asks the user for the fields of a form in the app's own dialog, by field name, trimmed. Resolves null when they
// cancel.
export function askForm(options: FormOptions): Promise<Record<string, string> | null> {
	return new Promise((resolve) => {
		if (showDialog === null) resolve(null);
		else showDialog({ kind: "form", options, resolve });
	});
}

function cancel(request: DialogRequest): void {
	if (request.kind === "confirm") request.resolve(false);
	else request.resolve(null);
}

// Shows the dialogs that askConfirm, askChoice, askText and askForm request, one at a time. The app renders it once.
export function DialogHost() {
	// NOTE: Each request has a number of its own, which keys its dialog, so that a request that replaces another of
	// the same kind starts afresh rather than keep what was typed into the other.
	const [shown, setShown] = useState<{ request: DialogRequest; number: number } | null>(null);
	const requestRef = useRef<DialogRequest | null>(null);
	const requestCount = useRef(0);

	useEffect(() => {
		showDialog = (next) => {
			// A new request replaces an open one, which counts as cancelled.
			if (requestRef.current !== null) cancel(requestRef.current);
			requestRef.current = next;
			requestCount.current += 1;
			setShown({ request: next, number: requestCount.current });
		};
		return () => {
			showDialog = null;
		};
	}, []);

	if (shown === null) return null;
	const { request, number } = shown;
	const close = () => {
		requestRef.current = null;
		setShown(null);
	};
	switch (request.kind) {
		case "confirm":
			return (
				<ConfirmDialog
					key={number}
					options={request.options}
					onAnswer={(confirmed) => {
						request.resolve(confirmed);
						close();
					}}
				/>
			);
		case "choice":
			return (
				<ChoiceDialog
					key={number}
					options={request.options}
					onAnswer={(value) => {
						request.resolve(value);
						close();
					}}
				/>
			);
		case "form":
			return (
				<FormDialog
					key={number}
					options={request.options}
					onAnswer={(values) => {
						request.resolve(values);
						close();
					}}
				/>
			);
	}
}

// daisyUI's modal on the browser's own dialog, which keeps the focus inside it and cancels on Escape.
export function DialogFrame({
	title,
	role = "dialog",
	onCancel,
	children,
}: {
	title: string;
	role?: "dialog" | "alertdialog";
	onCancel: () => void;
	children: ReactNode;
}) {
	const dialogRef = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = dialogRef.current;
		dialog?.showModal();
		// NOTE: showModal focuses the dialog's first control, so the control marked with data-autofocus, such as the main
		// button, takes the focus after it.
		dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
	}, []);
	return (
		<dialog
			ref={dialogRef}
			className="modal"
			role={role}
			aria-label={title}
			onCancel={(event) => {
				// NOTE: The owner closes the dialog by unmounting it, so the browser does not close it on its own.
				event.preventDefault();
				onCancel();
			}}
		>
			{children}
			<div className="modal-backdrop">
				<button type="button" aria-label="Cancel" onClick={onCancel} />
			</div>
		</dialog>
	);
}

export function DialogActions({
	onCancel,
	cancelLabel = "Cancel",
	children,
}: {
	onCancel: () => void;
	cancelLabel?: string;
	children: ReactNode;
}) {
	return (
		<div className="modal-action mt-1">
			<button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
				{cancelLabel}
			</button>
			{children}
		</div>
	);
}

function ConfirmDialog({ options, onAnswer }: { options: ConfirmOptions; onAnswer: (confirmed: boolean) => void }) {
	const cancelDialog = () => onAnswer(false);
	return (
		<DialogFrame title={options.title} role="alertdialog" onCancel={cancelDialog}>
			<div className="modal-box flex flex-col gap-3 p-5">
				<h3 className="font-semibold">{options.title}</h3>
				{options.message !== undefined && <div className="text-sm text-base-content/80">{options.message}</div>}
				<DialogActions onCancel={cancelDialog}>
					<button
						type="button"
						data-autofocus
						className={`btn btn-sm ${options.danger === true ? "btn-error" : "btn-primary"}`}
						onClick={() => onAnswer(true)}
					>
						{options.confirmLabel}
					</button>
				</DialogActions>
			</div>
		</DialogFrame>
	);
}

function ChoiceDialog({
	options,
	onAnswer,
}: {
	options: ChoiceOptions<string>;
	onAnswer: (value: string | null) => void;
}) {
	const cancelDialog = () => onAnswer(null);
	return (
		<DialogFrame title={options.title} onCancel={cancelDialog}>
			<div className="modal-box flex flex-col gap-3 p-5">
				<h3 className="font-semibold">{options.title}</h3>
				{options.message !== undefined && <div className="text-sm text-base-content/80">{options.message}</div>}
				<DialogActions onCancel={cancelDialog} cancelLabel={options.cancelLabel}>
					{options.choices.toReversed().map(({ value, label }, index, reversed) => {
						const isMain = index === reversed.length - 1;
						return (
							<button
								key={value}
								type="button"
								data-autofocus={isMain || undefined}
								className={`btn btn-sm ${isMain ? "btn-primary" : "btn-ghost"}`}
								onClick={() => onAnswer(value)}
							>
								{label}
							</button>
						);
					})}
				</DialogActions>
			</div>
		</DialogFrame>
	);
}

function FormDialog({
	options,
	onAnswer,
}: {
	options: FormOptions;
	onAnswer: (values: Record<string, string> | null) => void;
}) {
	const [values, setValues] = useState<Record<string, string>>(() =>
		Object.fromEntries(
			options.fields.map((field) => [field.name, field.initialValue ?? field.choices?.[0]?.value ?? ""]),
		),
	);
	const firstInputRef = useRef<FieldElement>(null);
	const cancelDialog = () => onAnswer(null);
	const isComplete = options.fields.every(
		(field) => field.optional === true || (values[field.name] ?? "").trim() !== "",
	);

	// The first field takes the focus with its text selected, so that typing replaces it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: Only the text that the dialog opens with is selected.
	useEffect(() => {
		const input = firstInputRef.current;
		if (input === null) return;
		input.focus();
		if (input instanceof HTMLSelectElement) return;
		const extension = options.fields[0]?.selectFileName === true ? input.value.lastIndexOf(".") : -1;
		input.setSelectionRange(0, extension > 0 ? extension : input.value.length);
	}, []);

	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (!isComplete) return;
		onAnswer(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.trim()])));
	};

	return (
		<DialogFrame title={options.title} onCancel={cancelDialog}>
			{/* NOTE: A field's own input can float suggestions below it, which daisyUI's modal box would cut off where it
			scrolls. */}
			<form className="modal-box flex flex-col gap-3 overflow-visible p-5" onSubmit={submit}>
				<h3 className="font-semibold">{options.title}</h3>
				{options.fields.map((field, index) => (
					<FormDialogField
						key={field.name}
						field={field}
						fallbackLabel={options.title}
						value={values[field.name] ?? ""}
						onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
						inputRef={index === 0 ? firstInputRef : undefined}
					/>
				))}
				<DialogActions onCancel={cancelDialog}>
					<button type="submit" className="btn btn-sm btn-primary" disabled={!isComplete}>
						{options.confirmLabel}
					</button>
				</DialogActions>
			</form>
		</DialogFrame>
	);
}

function FormDialogField({
	field,
	fallbackLabel,
	value,
	onChange,
	inputRef,
}: {
	field: FormField;
	// What assistive technology calls a field without a label of its own.
	fallbackLabel: string;
	value: string;
	onChange: (value: string) => void;
	inputRef: RefObject<FieldElement | null> | undefined;
}) {
	const id = useId();
	const ariaLabel = field.label === undefined ? fallbackLabel : undefined;
	const input =
		field.choices !== undefined ? (
			<select
				ref={inputRef as RefObject<HTMLSelectElement | null> | undefined}
				id={id}
				className="select select-sm w-full"
				aria-label={ariaLabel}
				value={value}
				onChange={(event) => onChange(event.target.value)}
			>
				{field.choices.map((choice) => (
					<option key={choice.value} value={choice.value}>
						{choice.label}
					</option>
				))}
			</select>
		) : field.multiline === true || field.multiple === true ? (
			<textarea
				ref={inputRef as RefObject<HTMLTextAreaElement | null> | undefined}
				id={id}
				className="textarea textarea-sm w-full"
				rows={field.multiple === true ? 4 : 6}
				aria-label={ariaLabel}
				placeholder={field.placeholder}
				maxLength={field.maxLength}
				value={value}
				onChange={(event) => onChange(event.target.value)}
			/>
		) : field.render !== undefined ? (
			field.render({
				id,
				value,
				onChange,
				label: ariaLabel,
				placeholder: field.placeholder,
				inputRef: inputRef as RefObject<HTMLInputElement | null> | undefined,
			})
		) : (
			<input
				ref={inputRef as RefObject<HTMLInputElement | null> | undefined}
				id={id}
				className="input input-sm w-full"
				aria-label={ariaLabel}
				placeholder={field.placeholder}
				maxLength={field.maxLength}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					// NOTE: Enter that ends an IME's conversion would send the form otherwise.
					if (event.key === "Enter" && belongsToInputMethod(event.nativeEvent)) event.preventDefault();
				}}
			/>
		);
	const note = field.note !== undefined && <p className="text-sm text-base-content/70">{field.note}</p>;
	if (field.label === undefined) {
		return (
			<>
				{input}
				{note}
			</>
		);
	}
	return (
		<div className="flex flex-col gap-1 text-sm">
			<label htmlFor={id} className="text-base-content/70">
				{field.label}
			</label>
			{input}
			{note}
		</div>
	);
}
