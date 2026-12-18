import type { Options } from "react-markdown";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough/parseOnly";
import remarkGfm from "remark-gfm";

// NOTE: CommonMark leaves ** and ~~ as text between a closing bracket such as 」 and a letter such as を that follows
// it, which Japanese text has all the time. The CJK-friendly plugins close them. The strikethrough one works only
// after remark-gfm, and the app only parses Markdown, so both take their parse-only entries.
export const REMARK_PLUGINS: Options["remarkPlugins"] = [
	remarkGfm,
	remarkCjkFriendly,
	remarkCjkFriendlyGfmStrikethrough,
];
