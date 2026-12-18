import type { FlashProgress } from "../flasher.ts";

function describe(progress: FlashProgress): string {
	switch (progress.step) {
		case "connecting":
			return "Connecting to the device…";
		case "writing":
			return `Writing… ${progress.percent}%`;
		case "restarting":
			return "Restarting the device…";
	}
}

// How far writing the firmware has come, which the device needs to stay connected for.
export function FlashProgressView({ progress }: { progress: FlashProgress }) {
	return (
		<div className="flex flex-col gap-2" role="status">
			<p className="flex items-center gap-2 text-sm">
				<span className="loading loading-spinner loading-sm" />
				{describe(progress)}
			</p>
			<progress
				className="progress progress-primary w-full"
				value={progress.step === "writing" ? progress.percent : undefined}
				max={100}
			/>
			<p className="text-sm text-base-content/70">Keep the device connected until this finishes.</p>
		</div>
	);
}
