import { useEffect, useRef, useState } from "react";
import type { AgentKind } from "../../../shared/agent-server-protocol.ts";
import { openLinuxShell } from "../agent-linux.ts";
import { saveSignIn } from "../agent-sign-in.ts";
import { AGENTS } from "../agents.ts";
import { errorMessage } from "../api.ts";
import { showError, showToast } from "../toasts.ts";

// A terminal of a shell in this browser's Linux, where the user signs the agent in.
// NOTE: xterm.js loads only when the terminal opens.
function AgentTerminal({ kind }: { kind: AgentKind }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cleanup: (() => void) | null = null;
		let isCancelled = false;
		(async () => {
			const [{ Terminal }, { FitAddon }] = await Promise.all([
				import("@xterm/xterm"),
				import("@xterm/addon-fit"),
				import("@xterm/xterm/css/xterm.css"),
			]);
			const element = containerRef.current;
			if (isCancelled || element === null) {
				return;
			}
			const terminal = new Terminal({ fontSize: 13, cursorBlink: true });
			const fit = new FitAddon();
			terminal.loadAddon(fit);
			terminal.open(element);
			fit.fit();
			terminal.focus();
			terminal.write("Starting Linux in this browser...\r\n");
			const shell = await openLinuxShell(terminal.cols, terminal.rows);
			if (isCancelled) {
				await shell.close();
				terminal.dispose();
				return;
			}
			terminal.write(`${AGENTS[kind].signInSteps}\r\n\r\n`);
			void shell.output
				.pipeTo(new WritableStream({ write: (bytes) => terminal.write(bytes) }))
				.catch(() => undefined)
				.finally(() => terminal.write("\r\n[The terminal closed]\r\n"));
			const input = terminal.onData((data) => void shell.write(data).catch(() => undefined));
			const resize = terminal.onResize(({ cols, rows }) => shell.resize(cols, rows));
			const observer = new ResizeObserver(() => fit.fit());
			observer.observe(element);
			cleanup = () => {
				observer.disconnect();
				input.dispose();
				resize.dispose();
				void shell.close().catch(() => undefined);
				terminal.dispose();
			};
		})().catch((loadError: unknown) => setError(errorMessage(loadError)));
		return () => {
			isCancelled = true;
			cleanup?.();
		};
	}, [kind]);

	return (
		<div className="flex flex-col gap-2">
			<div ref={containerRef} className="h-[60vh] min-h-64 overflow-hidden rounded-box bg-black p-2" />
			{error === null ? null : <p className="text-sm text-error">{error}</p>}
		</div>
	);
}

// Signs the agent in with a terminal of this browser's Linux, and when the user closes it, keeps the credentials that
// the agent saved in this browser.
export function AgentSignInDialog({
	kind,
	isOpen,
	onClose,
}: {
	kind: AgentKind;
	isOpen: boolean;
	onClose: () => void;
}) {
	const agent = AGENTS[kind];
	const dialogRef = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (isOpen && dialog !== null && !dialog.open) {
			dialog.showModal();
		} else if (!isOpen && dialog?.open === true) {
			dialog.close();
		}
	}, [isOpen]);

	const finish = async () => {
		try {
			const isSaved = await saveSignIn(kind);
			onClose();
			if (isSaved) showToast("success", `Signed in to ${agent.account}.`);
		} catch (error) {
			onClose();
			showError(errorMessage(error));
		}
	};

	return (
		<dialog ref={dialogRef} className="modal" onClose={() => isOpen && void finish()}>
			<div className="modal-box flex w-11/12 max-w-5xl flex-col gap-3">
				<h3 className="text-lg font-bold">
					Sign {agent.name} in to {agent.account}
				</h3>
				<p className="text-sm text-base-content/70">{agent.signInSteps} Only this browser keeps the sign-in.</p>
				{isOpen ? <AgentTerminal kind={kind} /> : null}
				<div className="modal-action mt-0">
					<button type="button" className="btn btn-primary" onClick={() => dialogRef.current?.close()}>
						Done
					</button>
				</div>
			</div>
		</dialog>
	);
}
