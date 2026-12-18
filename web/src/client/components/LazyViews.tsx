import { type ReactNode, Suspense } from "react";
import { lazyComponent } from "../lazy-component.ts";

// NOTE: The Markdown parser makes up much of the app's code, so it loads only when a text is first shown, and the rest
// of the app starts without it.
export const MarkdownText = lazyComponent(() => import("./MarkdownText.tsx").then((module) => module.MarkdownText));

// Shows a spinner in a view's place while its code loads.
export function LazyView({ children }: { children: ReactNode }) {
	return (
		<Suspense
			fallback={
				<div className="flex flex-1 items-center justify-center">
					<span className="loading loading-spinner loading-sm text-base-content/50" />
				</div>
			}
		>
			{children}
		</Suspense>
	);
}
