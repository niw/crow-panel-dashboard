import Cpu from "lucide-react/icons/cpu";
import Upload from "lucide-react/icons/upload";
import { useState } from "react";
import { AdHocUpdateDialog } from "../components/AdHocUpdateDialog.tsx";
import { FirmwareList } from "../components/FirmwareList.tsx";
import { PageContent, PageHeader } from "../components/PageHeader.tsx";
import { PageColumn } from "../components/PageSection.tsx";
import { isSerialAvailable } from "../serial-port.ts";

// The published firmware releases, which a device connected over USB can be given, and an update with a build that is
// not published.
export function FirmwarePage() {
	const [isUpdating, setIsUpdating] = useState(false);
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={Cpu} title="Firmware">
				<button
					type="button"
					className="btn btn-sm"
					disabled={!isSerialAvailable()}
					title={isSerialAvailable() ? undefined : "Requires Chrome or Edge on HTTPS or localhost"}
					onClick={() => setIsUpdating(true)}
				>
					<Upload className="size-4" />
					Ad hoc update
				</button>
			</PageHeader>
			<PageContent>
				<PageColumn>
					<FirmwareList />
				</PageColumn>
			</PageContent>
			{isUpdating && <AdHocUpdateDialog onClose={() => setIsUpdating(false)} />}
		</div>
	);
}
