import TriangleAlert from "lucide-react/icons/triangle-exclamation-point";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { errorMessage } from "../api.ts";
import { CodeLoadError } from "../lazy-component.ts";

interface ErrorBoundaryProps {
	children: ReactNode;
	// What the content shows, such as the page's path. Showing something else clears the error.
	resetKey?: string;
}

interface ErrorBoundaryState {
	error: unknown;
	resetKey: string | undefined;
}

// Shows an error in place of the content that failed to render, which React would otherwise remove with the
// whole app, leaving a blank page.
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
	state: ErrorBoundaryState = { error: undefined, resetKey: this.props.resetKey };

	static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
		return { error };
	}

	static getDerivedStateFromProps(
		props: ErrorBoundaryProps,
		state: ErrorBoundaryState,
	): Partial<ErrorBoundaryState> | null {
		return props.resetKey === state.resetKey ? null : { error: undefined, resetKey: props.resetKey };
	}

	componentDidCatch(error: unknown, info: ErrorInfo) {
		console.error(error, info.componentStack);
	}

	render() {
		const { error } = this.state;
		if (error === undefined) return this.props.children;
		const isCodeLoad = error instanceof CodeLoadError;
		return (
			<div className="flex flex-1 items-center justify-center p-6">
				<div role="alert" className="flex max-w-md flex-col items-center gap-3 text-center">
					<TriangleAlert className="size-8 text-warning" />
					<p className="font-medium">
						{isCodeLoad ? "This page could not load." : "Something went wrong while showing this page."}
					</p>
					<p className="text-sm text-base-content/60">
						{isCodeLoad ? "The app may have been updated. Reloading usually fixes it." : errorMessage(error)}
					</p>
					<button type="button" className="btn btn-primary btn-sm" onClick={() => location.reload()}>
						Reload
					</button>
				</div>
			</div>
		);
	}
}
