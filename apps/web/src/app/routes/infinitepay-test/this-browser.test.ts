import { expect, it } from "vitest"

import { whereWords } from "./this-browser"

it.each([
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)",
    false,
    "iPhone · navegador",
  ],
  ["Mozilla/5.0 (Linux; Android 16; Pixel 9)", true, "Android · app instalado"],
  ["Mozilla/5.0 (X11; Linux x86_64)", false, "outro aparelho · navegador"],
])("%s", (userAgent, installed, words) => {
  expect(whereWords({ userAgent, installed })).toBe(words)
})
