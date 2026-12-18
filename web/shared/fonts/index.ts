import { decodeFontFamily } from "./font.ts";
import notoSansJp from "./font-noto-sans-jp.json" with { type: "json" };

export type { Font } from "./font.ts";

const font = await decodeFontFamily(notoSansJp);
export const fontTiny = font(0);
export const fontSmall = font(1);
export const fontMedium = font(2);
export const fontLarge = font(3, { font: fontMedium, scale: 3 });
export const fontClock = font(4, { font: fontMedium, scale: 5 });
