import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import { REMARK_PLUGINS } from "../markdown.ts";

// NOTE: Links open apart from the app, since they lead to pages that the agent read, such as the documentation of an
// API.
const COMPONENTS: Components = {
	a: ({ node: _node, children, ...props }) => (
		<a target="_blank" rel="noreferrer" {...props}>
			{children}
		</a>
	),
};

// A Markdown text, such as a message of the agent.
// NOTE: Parsing Markdown is costly, so a text parses again only when it changes. react-markdown renders no raw HTML
// without rehype-raw, which is left out, since the agent writes the text after reading pages from outside.
export const MarkdownText = memo(function MarkdownText({ text, className = "" }: { text: string; className?: string }) {
	return (
		<div className={`markdown ${className}`}>
			<Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
				{text}
			</Markdown>
		</div>
	);
});
