import Cpu from "lucide-react/icons/cpu";
import Usb from "lucide-react/icons/usb";
import { useState } from "react";
import { useFirmwareRelease } from "../api.ts";
import { confirmDeletingRelease, FirmwareMenuItems, InstallReleaseDialog } from "../components/FirmwareMenuItems.tsx";
import { PageMenu } from "../components/ItemActions.tsx";
import { PageContent, PageError, PageHeader, PageLoading } from "../components/PageHeader.tsx";
import { PageColumn, PageSection } from "../components/PageSection.tsx";
import { formatOffset } from "../flasher.ts";
import { formatDateTime, formatSize } from "../format.ts";
import { navigate, useParams } from "../router.tsx";
import { isSerialAvailable } from "../serial-port.ts";

export function FirmwareReleasePage() {
	const { releaseId = "" } = useParams();
	const { data: release, error } = useFirmwareRelease(releaseId);
	const [isInstalling, setIsInstalling] = useState(false);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={Cpu} back="/firmware" title={release?.version ?? "Release"}>
				{release === undefined ? null : (
					<>
						<button
							type="button"
							className="btn btn-primary btn-sm"
							disabled={!isSerialAvailable()}
							title={isSerialAvailable() ? undefined : "Requires Chrome or Edge on HTTPS or localhost"}
							onClick={() => setIsInstalling(true)}
						>
							<Usb className="size-4" />
							Install
						</button>
						<PageMenu label={`Actions for ${release.version}`}>
							{(actions) => (
								<FirmwareMenuItems
									onInstall={() => setIsInstalling(true)}
									onDelete={async () => {
										if (await confirmDeletingRelease(release, actions)) {
											navigate("/firmware", { replace: true });
										}
									}}
								/>
							)}
						</PageMenu>
					</>
				)}
			</PageHeader>
			{release === undefined ? (
				error === undefined ? (
					<PageLoading message="Loading the release" />
				) : (
					<PageError>The release was not found.</PageError>
				)
			) : (
				<PageContent>
					<PageColumn>
						<PageSection title="Release">
							<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
								<dt className="text-base-content/70">Published</dt>
								<dd>{formatDateTime(release.createdAt)}</dd>
								<dt className="text-base-content/70">Build</dt>
								<dd className="break-all font-mono text-xs leading-5">{release.appSha256}</dd>
							</dl>
							{release.notes === "" ? null : <p className="text-sm whitespace-pre-wrap">{release.notes}</p>}
						</PageSection>
						<PageSection title="Images">
							<table className="table table-sm">
								<thead>
									<tr>
										<th>Offset</th>
										<th>Name</th>
										<th className="text-right">Size</th>
									</tr>
								</thead>
								<tbody>
									{release.parts.map((part) => (
										<tr key={part.name}>
											<td className="font-mono">{formatOffset(part.offset)}</td>
											<td>{part.name}</td>
											<td className="text-right">{formatSize(part.size)}</td>
										</tr>
									))}
								</tbody>
							</table>
						</PageSection>
					</PageColumn>
				</PageContent>
			)}
			{release === undefined || !isInstalling ? null : (
				<InstallReleaseDialog release={release} onClose={() => setIsInstalling(false)} />
			)}
		</div>
	);
}
