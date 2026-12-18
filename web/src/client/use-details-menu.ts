import { useCallback, useRef } from "react";

// Closes the menu. The focus, when it is inside, goes back to the menu's button, since the items that held it hide.
function closeMenu(menu: HTMLDetailsElement): void {
	if (menu.contains(document.activeElement)) menu.querySelector("summary")?.focus();
	menu.removeAttribute("open");
}

// A dropdown menu on a <details> element, which opens on a tap where a focus-based menu does not, as in
// Safari on iPad. It closes on a press outside it or on Escape, and `close` closes it after a choice.
// NOTE: A page can have many menus, so a menu listens to the document only while it is open. Escape is heard
// there too, since a click on the menu's button does not focus it in every browser. The menu's own element hears
// Escape while it has the focus, since the document starts listening only once the menu's toggle event comes.
// `menuRef` is a callback ref, so that a menu that renders later than its component, such as once the choices it
// offers have loaded, still closes on a press outside it.
export function useDetailsMenu() {
	const elementRef = useRef<HTMLDetailsElement | null>(null);
	const menuRef = useCallback((menu: HTMLDetailsElement | null) => {
		elementRef.current = menu;
		if (menu === null) return;
		const closeOutside = (event: PointerEvent) => {
			if (!menu.contains(event.target as Node)) menu.removeAttribute("open");
		};
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") closeMenu(menu);
		};
		const stopListening = () => {
			document.removeEventListener("pointerdown", closeOutside);
			document.removeEventListener("keydown", closeOnEscape);
		};
		const listenWhileOpen = () => {
			if (!menu.open) {
				stopListening();
				return;
			}
			document.addEventListener("pointerdown", closeOutside);
			document.addEventListener("keydown", closeOnEscape);
		};
		menu.addEventListener("toggle", listenWhileOpen);
		return () => {
			menu.removeEventListener("toggle", listenWhileOpen);
			stopListening();
			if (elementRef.current === menu) elementRef.current = null;
		};
	}, []);
	const close = () => {
		if (elementRef.current !== null) closeMenu(elementRef.current);
	};
	return { menuRef, close };
}
