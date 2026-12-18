import type { ReactNode } from "react";

// The column of a page's content, at a width that reads well.
export function PageColumn({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
	return (
		<section className={`mx-auto flex w-full flex-col gap-4 p-4 ${wide ? "max-w-7xl" : "max-w-5xl"}`}>
			{children}
		</section>
	);
}

// One titled block of a page, on a card.
export function PageSection({
	title,
	actions,
	children,
}: {
	title: ReactNode;
	actions?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section className="card bg-base-100 shadow-sm">
			<div className="card-body gap-4">
				<div className="flex items-center justify-between gap-2">
					<h2 className="card-title text-base">{title}</h2>
					{actions}
				</div>
				{children}
			</div>
		</section>
	);
}
