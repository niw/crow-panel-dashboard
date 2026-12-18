import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { DialogHost } from "./components/Dialogs.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { Toaster } from "./components/Toaster.tsx";
import "./index.css";
import { applyStoredThemePreference } from "./theme.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("The page has no #root element");

applyStoredThemePreference();

createRoot(root).render(
	<StrictMode>
		<ErrorBoundary>
			<App />
		</ErrorBoundary>
		<DialogHost />
		<Toaster />
	</StrictMode>,
);
