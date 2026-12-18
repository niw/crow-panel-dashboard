import MonitorSmartphone from "lucide-react/icons/monitor-smartphone";
import Plus from "lucide-react/icons/plus";
import { DeviceList } from "../components/DeviceList.tsx";
import { PageContent, PageHeader } from "../components/PageHeader.tsx";
import { PageColumn } from "../components/PageSection.tsx";
import { PairDeviceDialog } from "../components/PairDeviceDialog.tsx";
import { Link } from "../router.tsx";

export function DevicesPage() {
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={MonitorSmartphone} title="Devices">
				<PairDeviceDialog />
				<Link to="/devices/add" className="btn btn-sm max-[480px]:btn-square" title="Add device">
					<Plus className="size-4" />
					<span className="max-[480px]:sr-only">Add device</span>
				</Link>
			</PageHeader>
			<PageContent>
				<PageColumn>
					<DeviceList />
				</PageColumn>
			</PageContent>
		</div>
	);
}
