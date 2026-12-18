import { SaxesParser } from "saxes";

// As XML_MAXIMUM_DEPTH and MAXIMUM_ENTRIES in the firmware.
const MAXIMUM_DEPTH = 16;
const MAXIMUM_ENTRIES = 4096;

type XmlElement = {
	name: string;
	attributes?: { [key: string]: string };
	text?: string;
	children?: XmlElement[];
};

function trimXmlSpace(text: string): string {
	let first = 0;
	let end = text.length;
	while (first < end && " \t\r\n".includes(text.charAt(first))) {
		first++;
	}
	while (first < end && " \t\r\n".includes(text.charAt(end - 1))) {
		end--;
	}
	return text.slice(first, end);
}

// Builds the same tree as main/xml_data.c. Text belongs to its immediate element, and children stay in order.
export function parseXml(body: string): XmlElement {
	const parser = new SaxesParser({ xmlns: false });
	const stack: { node: XmlElement; text: string[] }[] = [];
	let root: XmlElement | undefined;
	let entries = 0;
	parser.on("xmldecl", ({ version, encoding }) => {
		if (version !== "1.0" || (encoding !== undefined && encoding.toLowerCase() !== "utf-8")) {
			throw new Error("Widget data must use UTF-8 XML 1.0");
		}
	});
	parser.on("doctype", () => {
		throw new Error("DOCTYPE is not supported in widget data");
	});
	parser.on("opentag", (tag) => {
		const attributes = Object.entries(tag.attributes);
		entries += 1 + attributes.length;
		if (stack.length === MAXIMUM_DEPTH || entries > MAXIMUM_ENTRIES) {
			throw new Error("Widget XML has too many nested elements or attributes");
		}
		const node: XmlElement = { name: tag.name };
		if (attributes.length > 0) {
			node.attributes = Object.fromEntries(attributes);
		}
		const parent = stack.at(-1);
		if (parent === undefined) {
			root = node;
		} else {
			parent.node.children ??= [];
			parent.node.children.push(node);
		}
		stack.push({ node, text: [] });
	});
	const appendText = (text: string) => stack.at(-1)?.text.push(text);
	parser.on("text", appendText);
	parser.on("cdata", appendText);
	parser.on("closetag", () => {
		const element = stack.pop();
		if (element !== undefined) {
			const text = trimXmlSpace(element.text.join(""));
			if (text !== "") {
				element.node.text = text;
			}
		}
	});
	parser.write(body).close();
	if (root === undefined) {
		throw new Error("Widget XML has no root element");
	}
	return root;
}
