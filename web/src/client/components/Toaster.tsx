import CircleCheck from "lucide-react/icons/circle-check";
import CircleAlert from "lucide-react/icons/circle-exclamation-point";
import X from "lucide-react/icons/x";
import { closeToast, useToasts } from "../toasts.ts";

// The toasts, on daisyUI's toast, in the window's bottom corner above everything else.
// NOTE: daisyUI's alert sizes its columns by their content, so a message with a long word, such as a path, would push
// the close button out. The message's column takes what is left instead, and breaks anywhere.
export function Toaster() {
	const toasts = useToasts();
	if (toasts.length === 0) return null;
	return (
		<div className="toast toast-end toast-bottom z-50">
			{toasts.map((toast) => (
				<div
					key={toast.id}
					role={toast.kind === "error" ? "alert" : "status"}
					className={`alert max-w-md grid-cols-[auto_minmax(0,1fr)_auto] items-start py-2 text-sm shadow-lg ${toast.kind === "error" ? "alert-error" : "alert-success"}`}
				>
					{toast.kind === "error" ? (
						<CircleAlert className="mt-0.5 size-4" />
					) : (
						<CircleCheck className="mt-0.5 size-4" />
					)}
					<span className="whitespace-pre-line wrap-anywhere">{toast.message}</span>
					<button
						type="button"
						className="btn btn-ghost btn-xs btn-square -my-0.5"
						aria-label="Close"
						onClick={() => closeToast(toast.id)}
					>
						<X className="size-3.5" />
					</button>
				</div>
			))}
		</div>
	);
}
