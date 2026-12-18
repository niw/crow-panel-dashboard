import { type ReactNode, useState } from "react";
import { useHistoryVisit, usePathname } from "../router.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { LazyView } from "./LazyViews.tsx";
import { DRAWER_ID } from "./PageHeader.tsx";
import { Sidebar } from "./Sidebar.tsx";

// The page frame: the sidebar on the left, which is a drawer behind each page header's menu button on narrow
// screens, and the page, which shows its own header.
export function AppShell({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	// NOTE: The drawer stays open only for the showing of the page where it was opened, so following a link closes
	// it, and so does going back to that page later.
	const visit = useHistoryVisit();
	const [drawerOpenedAt, setDrawerOpenedAt] = useState<number | null>(null);

	return (
		<div className="drawer h-dvh overflow-hidden lg:drawer-open">
			<input
				id={DRAWER_ID}
				type="checkbox"
				className="drawer-toggle"
				checked={drawerOpenedAt === visit}
				onChange={(event) => setDrawerOpenedAt(event.target.checked ? visit : null)}
			/>
			<div className="drawer-content flex h-dvh min-w-0 flex-col overflow-hidden bg-base-200">
				<main className="flex min-h-0 min-w-0 flex-1 flex-col">
					<ErrorBoundary resetKey={pathname}>
						<LazyView>{children}</LazyView>
					</ErrorBoundary>
				</main>
			</div>
			{/* NOTE: The sidebar scrolls by itself, and the side lets the splitter's grip reach over the content. */}
			<div className="drawer-side z-20 overscroll-none lg:overflow-visible">
				<label htmlFor={DRAWER_ID} className="drawer-overlay" aria-label="Close the sidebar" />
				<Sidebar />
			</div>
		</div>
	);
}
