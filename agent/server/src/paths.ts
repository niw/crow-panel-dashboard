import { homedir } from "node:os";
import { join } from "node:path";

export const HOME_DIR = homedir();
// Where the image has the agents.
export const CLAUDE_PATH = join(HOME_DIR, ".local", "bin", "claude");
export const CODEX_PATH = join(HOME_DIR, ".local", "bin", "codex");
export const WORKSPACE_DIR = process.env.WORKSPACE_DIR ?? "/workspace/widget";
export const WORKSPACE_TEMPLATE_DIR = new URL("../workspace", import.meta.url).pathname;
export const SCRIPT_FILE = "widget.lua";
// The widget's images, as <name>.pbm files.
export const IMAGES_DIR = "images";
