import EllipsisVertical from "lucide-react/icons/ellipsis-vertical";
import { type MouseEvent, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// The button that opened a menu, which the menu lines up below.
export type MenuOrigin = HTMLElement;

// The CSS anchor that the open menu lines up with. One menu is open at a time.
const MENU_ANCHOR = "--popup-menu-origin";

// A menu on daisyUI's dropdown as a popover, which floats over the page below its origin, or above it where there is
// no room below, and moves with its origin as the page scrolls. Choosing an item, clicking anywhere else, Escape,
// and leaving it with Tab close it. It takes focus when it opens, and gives it back to what had it when it closes.
// A <summary> opens a submenu without closing it. It goes at the end of the page, so that a menu around its origin,
// such as a list's or a tree's, does not style it as a submenu.
export function PopupMenu({
	origin,
	label,
	onClose,
	className = "w-56",
	children,
}: {
	origin: MenuOrigin;
	// What the menu is called to assistive technology.
	label: string;
	onClose: () => void;
	className?: string;
	// The menu's items, each an <li>.
	children: ReactNode;
}) {
	const menu = useRef<HTMLUListElement>(null);

	useLayoutEffect(() => {
		const element = menu.current;
		if (element === null) return;
		const opener = document.activeElement;
		origin.style.setProperty("anchor-name", MENU_ANCHOR);
		element.showPopover();
		element.querySelector<HTMLElement>("a, button, summary")?.focus({ preventScroll: true });
		return () => {
			origin.style.removeProperty("anchor-name");
			const focused = document.activeElement;
			if ((focused === null || focused === document.body) && opener instanceof HTMLElement) {
				opener.focus({ preventScroll: true });
			}
		};
	}, [origin]);

	return createPortal(
		// biome-ignore lint/a11y/useKeyWithClickEvents: Choosing an item with the keyboard clicks it too, which closes the menu here.
		<ul
			ref={menu}
			popover="auto"
			tabIndex={-1}
			aria-label={label}
			className={`dropdown dropdown-end menu max-h-[calc(100dvh-1rem)] flex-nowrap scroll-panel rounded-box bg-base-100 p-2 shadow-lg [position-anchor:--popup-menu-origin] [position-try-fallbacks:flip-block] ${className}`}
			onToggle={(event) => {
				if ((event.nativeEvent as ToggleEvent).newState === "closed") onClose();
			}}
			onClick={(event) => {
				if (event.target instanceof Element && event.target.closest("button, a") !== null) onClose();
			}}
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) onClose();
			}}
		>
			{children}
		</ul>,
		document.body,
	);
}

// Which item a list's or a page's menu is open for, below the actions button at the end of the item's row or of the
// page's header.
// NOTE: The menu does not take over right-clicks, which keep the browser's own menu.
export type ItemMenu<Item> = ReturnType<typeof useItemMenu<Item>>;

export function useItemMenu<Item>() {
	const [menu, setMenu] = useState<{ item: Item; origin: MenuOrigin } | null>(null);
	const close = useCallback(() => setMenu(null), []);
	return {
		menu,
		openBelow: (item: Item, event: MouseEvent<HTMLElement>) => setMenu({ item, origin: event.currentTarget }),
		close,
	};
}

// The button at the end of a row or of a page's header that opens the menu of what it shows, below itself.
export function ItemMenuButton({
	label,
	expanded,
	onOpen,
	className = "",
}: {
	label: string;
	expanded: boolean;
	onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
	className?: string;
}) {
	// NOTE: A press on the button of the open menu closes the menu as a press outside it, before the button's click,
	// which would then open it again.
	const pressedWhileExpanded = useRef(false);
	return (
		<button
			type="button"
			className={`btn btn-ghost btn-xs btn-square shrink-0 ${className}`}
			aria-label={label}
			aria-haspopup="menu"
			aria-expanded={expanded}
			title={label}
			onPointerDown={() => {
				pressedWhileExpanded.current = expanded;
			}}
			onClick={(event) => {
				if (pressedWhileExpanded.current) pressedWhileExpanded.current = false;
				else onOpen(event);
			}}
		>
			<EllipsisVertical className="size-3.5" />
		</button>
	);
}
