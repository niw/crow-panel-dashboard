import ArrowDownUp from "lucide-react/icons/arrow-down-up";
import Cpu from "lucide-react/icons/cpu";
import { useState } from "react";
import type { FirmwareRelease } from "../../../shared/api.ts";
import { formatRelativeTime, formatSize } from "../format.ts";
import { confirmDeletingRelease, FirmwareMenuItems, InstallReleaseDialog } from "./FirmwareMenuItems.tsx";
import { ItemList, type ListChoice } from "./ItemList.tsx";

const FIRMWARE_CHOICES: ListChoice[] = [
	{
		parameter: "sort",
		name: "Sort",
		icon: ArrowDownUp,
		choices: [
			{ value: "published", label: "Last published" },
			{ value: "version", label: "Version" },
		],
	},
];

function releaseSize(release: FirmwareRelease): number {
	return release.parts.reduce((sum, part) => sum + part.size, 0);
}

export function FirmwareList() {
	const [installing, setInstalling] = useState<FirmwareRelease | null>(null);
	return (
		<>
			<ItemList<FirmwareRelease>
				path="/firmware"
				choices={FIRMWARE_CHOICES}
				emptyMessage="No releases. Publish a firmware build with npm run release:firmware in web/."
				menuLabel={(release) => `Actions for ${release.version}`}
				menu={(release, actions) => (
					<FirmwareMenuItems
						onInstall={() => setInstalling(release)}
						onDelete={() => void confirmDeletingRelease(release, actions)}
					/>
				)}
			>
				{(release) => (
					<ItemList.Row
						item={release}
						to={`/firmware/${release.id}`}
						leading={
							<div className="flex size-12 items-center justify-center rounded-field bg-base-200">
								<Cpu className="size-5 text-base-content/70" />
							</div>
						}
						menuLabel={`Actions for ${release.version}`}
						title={<span className="font-semibold">{release.version}</span>}
						details={`${formatSize(releaseSize(release))}, published ${formatRelativeTime(release.createdAt)}${
							release.notes === "" ? "" : ` · ${release.notes.split("\n")[0]}`
						}`}
					/>
				)}
			</ItemList>
			{installing === null ? null : <InstallReleaseDialog release={installing} onClose={() => setInstalling(null)} />}
		</>
	);
}
