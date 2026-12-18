// Runs check-widget, which the page that runs the agent serves as a command of its Linux, and reads what it found.
// NOTE: The page draws the widget with the web app's own Lua renderer, since Node.js on the guest's emulated CPU takes
// seconds to do the same.

import { execFile } from "node:child_process";

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

export interface CheckResult {
    // The definition that the script declares.
    definition: unknown;
    // Each problem that the check found, as a line.
    problems: string[];
}

function isCheckResult(value: unknown): value is CheckResult {
    if (typeof value !== "object" || value === null) return false;
    const result = value as Partial<CheckResult>;
    return Array.isArray(result.problems) && result.problems.every((problem) => typeof problem === "string");
}

export function checkWidget(cwd: string, script: string): Promise<CheckResult> {
    return new Promise((resolve, reject) => {
        // NOTE: check-widget exits with 1 when it found problems, which it reports in its output all the same.
        execFile("check-widget", ["--json", script], { cwd, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
            let result: unknown;
            try {
                result = JSON.parse(stdout);
            } catch {
                result = null;
            }
            if (isCheckResult(result)) {
                resolve(result);
            } else {
                reject(new Error(`check-widget failed: ${(stderr || error?.message || stdout).slice(-2000)}`));
            }
        });
    });
}
