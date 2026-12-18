import { type ReactNode, useState } from "react";
import { errorMessage } from "../api.ts";
import { isCancelled } from "../device-setup.ts";
import { type FlashImage, type FlashProgress, flash } from "../flasher.ts";
import { requestDevicePort } from "../serial-port.ts";
import { DialogActions, DialogFrame } from "./Dialogs.tsx";
import { FlashProgressView } from "./FlashProgress.tsx";

type Step = { kind: "ready" } | { kind: "writing"; progress: FlashProgress } | { kind: "done" };

// Writes firmware to a device connected over USB, or only to the device of `deviceId`. `children` says what it writes,
// and `load` reads it once the user starts, which `canStart` allows.
export function FlashDialog({
	title,
	deviceId,
	canStart = true,
	load,
	onClose,
	children,
}: {
	title: string;
	deviceId?: string;
	canStart?: boolean;
	load: () => Promise<FlashImage[]>;
	onClose: () => void;
	children: ReactNode;
}) {
	const [step, setStep] = useState<Step>({ kind: "ready" });
	const [error, setError] = useState<string | null>(null);
	// NOTE: The dialog stays while it writes, since closing it would leave the device half written.
	const close = () => {
		if (step.kind !== "writing") onClose();
	};

	const start = async () => {
		setError(null);
		let port: SerialPort;
		try {
			port = await requestDevicePort();
		} catch (cause) {
			if (!isCancelled(cause)) setError(errorMessage(cause));
			return;
		}
		setStep({ kind: "writing", progress: { step: "connecting" } });
		try {
			await flash(port, await load(), (progress) => setStep({ kind: "writing", progress }), { deviceId });
			setStep({ kind: "done" });
		} catch (cause) {
			setError(errorMessage(cause));
			setStep({ kind: "ready" });
		}
	};

	return (
		<DialogFrame title={title} onCancel={close}>
			<div className="modal-box flex flex-col gap-4 p-5">
				<h3 className="font-semibold">{title}</h3>
				{step.kind === "ready" ? (
					<>
						{children}
						<p className="text-sm text-base-content/70">
							Connect the CrowPanel with a USB-C cable, and choose its USB serial port when the browser asks.
						</p>
						<DialogActions onCancel={close}>
							<button
								type="button"
								className="btn btn-sm btn-primary"
								data-autofocus
								disabled={!canStart}
								onClick={() => void start()}
							>
								Connect and write
							</button>
						</DialogActions>
					</>
				) : step.kind === "writing" ? (
					<FlashProgressView progress={step.progress} />
				) : (
					<>
						<div role="status" className="alert alert-success alert-soft text-sm">
							The device restarted with the firmware. A device without Wi-Fi starts in setup mode, where Add device on
							the Devices page sets it up.
						</div>
						<div className="modal-action mt-1">
							<button type="button" className="btn btn-sm btn-primary" data-autofocus onClick={onClose}>
								Done
							</button>
						</div>
					</>
				)}
				{error === null ? null : <p className="text-sm text-error">{error}</p>}
			</div>
		</DialogFrame>
	);
}
