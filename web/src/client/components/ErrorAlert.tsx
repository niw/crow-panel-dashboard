import TriangleAlert from "lucide-react/icons/triangle-exclamation-point";
import X from "lucide-react/icons/x";
import { type ReactNode, useState } from "react";

// A failure to show where it happened, which stays until it is closed. Closing it hides this message, and a
// failure that comes again after the error was cleared shows again. `onClose` also runs on closing, and `action`
// is a button that deals with the failure, such as one that tries again.
export function ErrorAlert({
	message,
	action,
	onClose,
}: {
	message: string;
	action?: ReactNode;
	onClose?: () => void;
}) {
	const [closedMessage, setClosedMessage] = useState<string | null>(null);
	if (closedMessage === message) return null;
	return (
		<div role="alert" className="alert alert-error alert-soft my-2">
			<TriangleAlert className="size-5" />
			<span>{message}</span>
			{action}
			<button
				type="button"
				className="btn btn-ghost btn-xs btn-square"
				aria-label="Dismiss"
				title="Dismiss"
				onClick={() => {
					setClosedMessage(message);
					onClose?.();
				}}
			>
				<X className="size-4" />
			</button>
		</div>
	);
}
