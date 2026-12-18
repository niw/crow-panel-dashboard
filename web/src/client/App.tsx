import { AppShell } from "./components/AppShell.tsx";
import { lazyComponent } from "./lazy-component.ts";
import { DevicePage } from "./pages/DevicePage.tsx";
import { DevicesPage } from "./pages/DevicesPage.tsx";
import { ImagesPage } from "./pages/ImagesPage.tsx";
import { WidgetPage } from "./pages/WidgetPage.tsx";
import { WidgetsPage } from "./pages/WidgetsPage.tsx";
import { Redirect, Route, Routes } from "./router.tsx";

// NOTE: The lists, which the app opens on, load with it. These pages load their code when first shown, so that the
// app starts without what only they use, such as the image editor, the script editor, the settings, and esptool-js.
const ImagePage = lazyComponent(() => import("./pages/ImagePage.tsx").then((module) => module.ImagePage));
const WidgetEditPage = lazyComponent(() =>
	import("./pages/WidgetEditPage.tsx").then((module) => module.WidgetEditPage),
);
const WidgetImagePage = lazyComponent(() =>
	import("./pages/WidgetImagePage.tsx").then((module) => module.WidgetImagePage),
);
const SettingsPage = lazyComponent(() => import("./pages/SettingsPage.tsx").then((module) => module.SettingsPage));
const AddDevicePage = lazyComponent(() => import("./pages/AddDevicePage.tsx").then((module) => module.AddDevicePage));
const FirmwarePage = lazyComponent(() => import("./pages/FirmwarePage.tsx").then((module) => module.FirmwarePage));
const FirmwareReleasePage = lazyComponent(() =>
	import("./pages/FirmwareReleasePage.tsx").then((module) => module.FirmwareReleasePage),
);

export function App() {
	return (
		<AppShell>
			<Routes>
				<Route path="/devices">
					<DevicesPage />
				</Route>
				<Route path="/devices/add">
					<AddDevicePage />
				</Route>
				<Route path="/devices/:deviceId">
					<DevicePage />
				</Route>
				<Route path="/widgets">
					<WidgetsPage />
				</Route>
				<Route path="/widgets/:widgetId">
					<WidgetPage />
				</Route>
				<Route path="/widgets/:widgetId/edit">
					<WidgetEditPage />
				</Route>
				<Route path="/widgets/:widgetId/images/:imageId">
					<WidgetImagePage />
				</Route>
				<Route path="/images">
					<ImagesPage />
				</Route>
				<Route path="/images/:imageId">
					<ImagePage />
				</Route>
				<Route path="/firmware">
					<FirmwarePage />
				</Route>
				<Route path="/firmware/:releaseId">
					<FirmwareReleasePage />
				</Route>
				<Route path="/settings">
					<Redirect to="/settings/general" />
				</Route>
				<Route path="/settings/:tab">
					<SettingsPage />
				</Route>
				<Route>
					<Redirect to="/devices" />
				</Route>
			</Routes>
		</AppShell>
	);
}
