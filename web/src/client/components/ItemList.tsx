import type { LucideIcon } from "lucide-react";
import { createContext, Fragment, type MouseEvent, type ReactNode, use, useState } from "react";
import { Link, usePageState, useSearchParams } from "../router.tsx";
import { changeListQuery, useListSearch, usePagedList } from "../use-paged-list.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { type ItemActions, runShowingStatus } from "./ItemActions.tsx";
import { ListFooter } from "./ListFooter.tsx";
import { ListToolbar } from "./ListToolbar.tsx";
import { ChoiceMenu, type MenuChoice } from "./MenuButton.tsx";
import { ItemMenuButton, PopupMenu, useItemMenu } from "./PopupMenu.tsx";

export type { ItemActions };

// A choice above a list, such as a filter or an order, kept in the URL's query under `parameter`.
// The first choice is the default, which the URL leaves out.
export interface ListChoice {
	parameter: string;
	// What is chosen, such as "Sort", which assistive technology says with the choice.
	name: string;
	icon: LucideIcon;
	choices: readonly MenuChoice<string>[];
}

function ListChoiceMenu({ choice }: { choice: ListChoice }) {
	const parameters = useSearchParams();
	const pageState = usePageState();
	const defaultValue = choice.choices[0]?.value ?? "";
	const value =
		choice.choices.find((candidate) => candidate.value === parameters.get(choice.parameter))?.value ?? defaultValue;
	return (
		<ChoiceMenu
			name={choice.name}
			icon={choice.icon}
			choices={choice.choices}
			value={value}
			onChange={(next) => changeListQuery({ [choice.parameter]: next === defaultValue ? undefined : next }, pageState)}
		/>
	);
}

interface ItemListState {
	// What the rows' items are busy with, such as "Deleting…", by their IDs.
	busy: ReadonlyMap<string, string>;
	openItemId: string | null;
	hasMenu: boolean;
	openMenu: (item: { id: string }, event: MouseEvent<HTMLElement>) => void;
}

const ItemListContext = createContext<ItemListState | null>(null);

function useItemList(): ItemListState {
	const state = use(ItemListContext);
	if (state === null) {
		throw new Error("ItemList.Row must be inside ItemList");
	}
	return state;
}

// One row of a list: `leading`, such as a picture, its title, a line of details below it, which both link to `to` when given, controls such as
// buttons after them, and the button of the item's menu at the end.
function ItemRow({
	item,
	to,
	leading,
	title,
	details,
	controls,
	menuLabel,
}: {
	item: { id: string };
	to?: string;
	leading?: ReactNode;
	title: ReactNode;
	details: ReactNode;
	controls?: ReactNode;
	// What the menu button is called, such as "Actions for Desk".
	menuLabel: string;
}) {
	const { busy, openItemId, hasMenu, openMenu } = useItemList();
	const status = busy.get(item.id);
	const isBusy = status !== undefined;
	const content = (
		<>
			<span className="truncate">{title}</span>
			<span className="truncate text-xs text-base-content/60">{isBusy ? status : details}</span>
		</>
	);
	return (
		<li className={isBusy ? "list-row items-center opacity-60" : "list-row items-center"}>
			{leading}
			{to === undefined ? (
				<div className="list-col-grow flex min-w-0 flex-col">{content}</div>
			) : (
				<Link
					to={to}
					className={
						isBusy ? "list-col-grow pointer-events-none flex min-w-0 flex-col" : "list-col-grow flex min-w-0 flex-col"
					}
				>
					{content}
				</Link>
			)}
			{controls}
			{isBusy ? (
				<span className="loading loading-spinner loading-xs" role="status" aria-label={status} />
			) : hasMenu ? (
				<ItemMenuButton label={menuLabel} expanded={openItemId === item.id} onOpen={(event) => openMenu(item, event)} />
			) : null}
		</li>
	);
}

// The value of a choice that the URL's query holds, or undefined for the default, which the URL leaves out.
function chosenValue(choice: ListChoice, parameters: URLSearchParams): string | undefined {
	const value = parameters.get(choice.parameter);
	return choice.choices.slice(1).some((candidate) => candidate.value === value) ? (value ?? undefined) : undefined;
}

// Lists the items at `path` a page at a time: the choices, the pages, and the search above, the rows, and the pages
// again below. The URL's query holds the choices, the search (`q`), and the page (`page`), so that a link and Back
// show the same list. A change of `version` reads the page again. One popup menu serves every row.
function ItemListRoot<Item extends { id: string }>({
	path,
	choices = [],
	emptyMessage,
	version,
	menuLabel,
	menu,
	children,
}: {
	path: string;
	choices?: readonly ListChoice[];
	emptyMessage: string;
	version?: number;
	menuLabel?: (item: Item) => string;
	// The items of an item's menu, each an <li>.
	menu?: (item: Item, actions: ItemActions) => ReactNode;
	// Renders an item as an ItemList.Row.
	children: (item: Item) => ReactNode;
}) {
	const parameters = useSearchParams();
	const search = useListSearch();
	const query = Object.fromEntries(choices.map((choice) => [choice.parameter, chosenValue(choice, parameters)]));
	const list = usePagedList<Item>(path, { ...query, q: search || undefined }, version);
	const itemMenu = useItemMenu<Item>();
	const [busy, setBusy] = useState<ReadonlyMap<string, string>>(new Map());

	const actionsFor = (item: Item): ItemActions => ({
		run: (status, action) =>
			runShowingStatus(
				(next) =>
					setBusy((current) => {
						const busyItems = new Map(current);
						if (next === null) {
							busyItems.delete(item.id);
						} else {
							busyItems.set(item.id, next);
						}
						return busyItems;
					}),
				status,
				action,
			),
	});

	const state: ItemListState = {
		busy,
		openItemId: itemMenu.menu?.item.id ?? null,
		hasMenu: menu !== undefined,
		openMenu: (item, event) => {
			const listed = list.items.find((candidate) => candidate.id === item.id);
			if (listed !== undefined) {
				itemMenu.openBelow(listed, event);
			}
		},
	};

	return (
		<ItemListContext value={state}>
			<div className="flex flex-col gap-4">
				<ListToolbar list={list}>
					{choices.map((choice) => (
						<ListChoiceMenu key={choice.parameter} choice={choice} />
					))}
				</ListToolbar>
				{list.error !== null && <ErrorAlert message={list.error} />}
				{list.items.length === 0 ? null : (
					<ul className="list rounded-box bg-base-100 shadow-sm">
						{list.items.map((item) => (
							<Fragment key={item.id}>{children(item)}</Fragment>
						))}
					</ul>
				)}
				{itemMenu.menu === null || menu === undefined ? null : (
					<PopupMenu
						origin={itemMenu.menu.origin}
						label={menuLabel?.(itemMenu.menu.item) ?? "Actions"}
						onClose={itemMenu.close}
					>
						{menu(itemMenu.menu.item, actionsFor(itemMenu.menu.item))}
					</PopupMenu>
				)}
				<ListFooter list={list} emptyMessage={emptyMessage} />
			</div>
		</ItemListContext>
	);
}

export const ItemList = Object.assign(ItemListRoot, { Row: ItemRow });
