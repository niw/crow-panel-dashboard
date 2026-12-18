import KeyRound from "lucide-react/icons/key-round";
import { useActionState, useRef } from "react";
import { errorMessage, pairDevice } from "../api.ts";
import { showToast } from "../toasts.ts";

interface FormState {
	error: string | null;
}

// The button that pairs a device that is already on the network, by the code that the device shows.
export function PairDeviceDialog() {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const [state, action, isPending] = useActionState(
		async (_state: FormState, form: FormData): Promise<FormState> => {
			try {
				const device = await pairDevice(String(form.get("code") ?? ""));
				showToast("success", `Paired ${device.name}`);
				dialogRef.current?.close();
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
				className="btn btn-sm max-[480px]:btn-square"
				title="Pair with code"
				onClick={() => {
					formRef.current?.reset();
					dialogRef.current?.showModal();
				}}
			>
				<KeyRound className="size-4" />
				<span className="max-[480px]:sr-only">Pair with code</span>
			</button>
			<dialog ref={dialogRef} className="modal">
				<div className="modal-box">
					<h3 className="text-lg font-bold">Pair a device</h3>
					<form ref={formRef} action={action} className="mt-4 flex flex-col gap-2">
						<fieldset className="fieldset">
							<legend className="fieldset-legend">Pairing code</legend>
							<input
								id="pairing-code"
								name="code"
								className="input w-full"
								placeholder="6-digit code"
								inputMode="numeric"
								pattern="\d{6}"
								maxLength={6}
								required
							/>
							<p className="label whitespace-normal">
								A CrowPanel that is set up with this server shows the code when it is not paired yet, such as after it
								is forgotten here.
							</p>
						</fieldset>
						{state.error === null ? null : <p className="text-sm text-error">{state.error}</p>}
						<div className="modal-action">
							<button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
								Cancel
							</button>
							<button type="submit" className="btn btn-primary" disabled={isPending}>
								Pair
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
