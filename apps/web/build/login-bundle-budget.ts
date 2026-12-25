// Build guard: what a first visit to the login and signup screens downloads
// (CLAUDE.md "Bundle budget"). Runs in `vite build`, so `bun run check` and
// the commit hook fail when the signed-in shell, the camera scanner, the
// label generator, the receipts, the InfinitePay charges, the reports or the
// full zod creep into that JS or it outgrows the budget.
import { gzipSync } from "node:zlib"

import type { Plugin } from "vite"

/** Initial JS of `/entrar` and of `/criar-conta`, gzip bytes, each. */
export const LOGIN_INITIAL_JS_BUDGET_GZIP = 205_000

/** Route modules a phone on 4G opens first, by URL. */
export const GUEST_ROUTE_MODULES: Record<string, string> = {
  "/entrar": "src/app/routes/auth/login.tsx",
  "/criar-conta": "src/app/routes/auth/signup.tsx",
}

/**
 * Signed-in frame: fetched after login (`src/app/lazy-shell.tsx`), with the
 * current store (its picker, switcher and state) that only the shell and
 * the screens use.
 */
export const SHELL_ONLY_MODULES: RegExp[] = [
  /\/src\/components\/layouts\//,
  /\/src\/components\/current-store\//,
  /\/src\/lib\/current-store\.tsx$/,
  /\/src\/components\/ui\/sidebar\.tsx$/,
  /\/src\/components\/ui\/tooltip\.tsx$/,
]

/**
 * Camera scanner and its decoders: fetched the first time a scanner opens
 * (`components/scanner/barcode-scanner.tsx` lazy-loads the rest).
 */
export const SCANNER_ONLY_MODULES: RegExp[] = [
  /\/src\/components\/scanner\//,
  /\/src\/lib\/barcode-decoder\.ts$/,
  /\/src\/lib\/zxing-detector\.ts$/,
  /\/node_modules\/barcode-detector\//,
  /\/node_modules\/zxing-wasm\//,
]

/**
 * Label sheet generator: the print overlay and the QR and PDF libraries,
 * fetched the first time "Imprimir etiquetas" is pressed
 * (`components/labels/print-labels.tsx` lazy-loads the rest); and the
 * label printer's Bluetooth library (niimbluelib and what only it uses),
 * fetched when she prints on the Niimbot (`components/labels/roll-services.ts`).
 */
export const LABEL_ONLY_MODULES: RegExp[] = [
  /\/src\/components\/labels\//,
  /\/src\/lib\/qr-code\.ts$/,
  /\/src\/lib\/label-pdf\.ts$/,
  /\/src\/lib\/page-drawing\.ts$/,
  /\/src\/lib\/standard-font-metrics\.ts$/,
  /\/node_modules\/lean-qr\//,
  /\/node_modules\/jspdf\//,
  /\/node_modules\/fflate\//,
  /\/node_modules\/@mmote\/niimbluelib\//,
  /\/node_modules\/async-mutex\//,
  /\/node_modules\/crc-32\//,
  /\/node_modules\/eventemitter3\//,
]

/**
 * Receipts (sale and fiado payment: PDF, WhatsApp text, copy): only the
 * sale and customer pages use them, and the PDF pages load when "Recibo em
 * PDF" is pressed. With them, the delivery services (share sheet, window
 * opener) and the clipboard helper.
 */
export const RECEIPT_ONLY_MODULES: RegExp[] = [
  /\/src\/features\/sales\/(components|utils)\/receipt-[^/]*$/,
  /\/src\/components\/delivery\//,
  /\/src\/lib\/window-opener\.ts$/,
  /\/src\/lib\/clipboard\.ts$/,
]

/**
 * Card charges in InfinitePay's app: everything named `charge` in sales
 * (charging, "Cobranças sem venda", and the public return page, which is a
 * guest route of its own but not a screen a login downloads), their routes
 * and the check for a phone; and its payment links, everything named
 * `payment-link` in sales and their routes.
 */
export const CHARGE_ONLY_MODULES: RegExp[] = [
  /\/src\/features\/sales\/[^/]+\/[^/]*charge[^/]*$/,
  /\/src\/app\/routes\/sales\/charge[^/]*$/,
  /\/src\/features\/sales\/[^/]+\/[^/]*payment-link[^/]*$/,
  /\/src\/app\/routes\/sales\/payment-link[^/]*$/,
  /\/src\/lib\/phone-system\.ts$/,
]

/**
 * The reports and the summary on "Início": only signed-in pages show them,
 * each report in its own chunk.
 */
export const REPORT_ONLY_MODULES: RegExp[] = [
  /\/src\/features\/reports\//,
  /\/src\/app\/routes\/reports\//,
]

/**
 * The full `zod` build: its method API, JSON Schema export and English
 * texts, ~9 kB gzip no guest screen uses. What the login loads
 * (`config/env`, `lib/api-client`, `lib/auth`) imports `zod/mini`; both share
 * `zod/v4/core`, so signed-in files keep `zod` and their schemas still fit
 * `api.get`.
 */
export const FULL_ZOD_MODULES: RegExp[] = [
  /\/node_modules\/zod\/v4\/classic\//,
  /\/node_modules\/zod\/v4\/locales\//,
  /\/node_modules\/zod\/v4\/core\/(to-json-schema|json-schema-[^/]*)\.js$/,
]

/** The parts of a Rolldown output chunk the guard reads. */
export type BuiltChunk = {
  fileName: string
  isEntry: boolean
  facadeModuleId: string | null
  imports: string[]
  code: string
  modules: Record<string, { renderedLength: number }>
}

export type InitialJs = {
  url: string
  files: string[]
  gzipBytes: number
  shellModules: string[]
  scannerModules: string[]
  labelModules: string[]
  receiptModules: string[]
  chargeModules: string[]
  reportModules: string[]
  fullZodModules: string[]
}

function normalize(path: string): string {
  return path.replaceAll("\\", "/")
}

/** The chunk plus everything it imports statically, by file name. */
function staticClosure(
  start: BuiltChunk,
  byFile: Map<string, BuiltChunk>
): BuiltChunk[] {
  const found = new Map<string, BuiltChunk>()
  const visit = (chunk: BuiltChunk) => {
    if (found.has(chunk.fileName)) return
    found.set(chunk.fileName, chunk)
    for (const file of chunk.imports) {
      const next = byFile.get(file)
      if (next) visit(next)
    }
  }
  visit(start)
  return [...found.values()]
}

function chunkOf(
  chunks: BuiltChunk[],
  matches: (chunk: BuiltChunk) => boolean,
  what: string
): BuiltChunk {
  const chunk = chunks.find(matches)
  if (!chunk) {
    const names = chunks.map((c) => c.fileName).join(", ")
    throw new Error(`login-bundle-budget: no chunk for ${what} in [${names}]`)
  }
  return chunk
}

/**
 * JS a first visit to `url` downloads before showing anything: the entry
 * chunk, the route's chunk and their static imports (dynamic ones load
 * later, if ever).
 *
 * @example initialJsOf(chunks, "/entrar", "src/app/routes/auth/login.tsx")
 */
export function initialJsOf(
  chunks: BuiltChunk[],
  url: string,
  routeModule: string
): InitialJs {
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const entry = chunkOf(chunks, (c) => c.isEntry, "the entry")
  const route = chunkOf(
    chunks,
    (c) => normalize(c.facadeModuleId ?? "").endsWith(`/${routeModule}`),
    routeModule
  )
  const closure = new Map(
    [...staticClosure(entry, byFile), ...staticClosure(route, byFile)].map(
      (chunk) => [chunk.fileName, chunk]
    )
  )
  const loaded = [...closure.values()]
  return {
    url,
    files: loaded.map((chunk) => chunk.fileName),
    gzipBytes: loaded.reduce((sum, c) => sum + gzipSync(c.code).length, 0),
    shellModules: loaded.flatMap((c) => modulesIn(c, SHELL_ONLY_MODULES)),
    scannerModules: loaded.flatMap((c) => modulesIn(c, SCANNER_ONLY_MODULES)),
    labelModules: loaded.flatMap((c) => modulesIn(c, LABEL_ONLY_MODULES)),
    receiptModules: loaded.flatMap((c) => modulesIn(c, RECEIPT_ONLY_MODULES)),
    chargeModules: loaded.flatMap((c) => modulesIn(c, CHARGE_ONLY_MODULES)),
    reportModules: loaded.flatMap((c) => modulesIn(c, REPORT_ONLY_MODULES)),
    fullZodModules: loaded.flatMap((c) => modulesIn(c, FULL_ZOD_MODULES)),
  }
}

function modulesIn(chunk: BuiltChunk, patterns: RegExp[]): string[] {
  return Object.entries(chunk.modules)
    .filter(
      ([id, module]) => module.renderedLength > 0 && matchesAny(id, patterns)
    )
    .map(
      ([id]) =>
        `${normalize(id).replace(/^.*\/src\//, "src/")} (in ${chunk.fileName})`
    )
}

function matchesAny(moduleId: string, patterns: RegExp[]): boolean {
  const id = normalize(moduleId)
  return patterns.some((pattern) => pattern.test(id))
}

/**
 * What's wrong with a guest route's initial JS, in words; empty when fine.
 *
 * @example budgetProblems(initialJsOf(chunks, "/entrar", LOGIN), 200_000)
 */
export function budgetProblems(js: InitialJs, budgetGzip: number): string[] {
  const problems = [
    ...js.shellModules.map(
      (module) =>
        `${js.url} loads the signed-in shell module ${module}: import it only behind src/app/lazy-shell.tsx`
    ),
    ...js.scannerModules.map(
      (module) =>
        `${js.url} loads the camera scanner module ${module}: render the lazy BarcodeScanner (src/components/scanner/barcode-scanner.tsx) from a signed-in screen instead`
    ),
    ...js.labelModules.map(
      (module) =>
        `${js.url} loads the label generator module ${module}: render the lazy PrintLabels (src/components/labels/print-labels.tsx) from a signed-in screen instead`
    ),
    ...js.receiptModules.map(
      (module) =>
        `${js.url} loads the receipt module ${module}: import receipts, delivery services and the clipboard helper only from signed-in screens`
    ),
    ...js.chargeModules.map(
      (module) =>
        `${js.url} loads the card charge module ${module}: import InfinitePay's charges only from the sales screens and the return page's own route`
    ),
    ...js.reportModules.map(
      (module) =>
        `${js.url} loads the report module ${module}: import the reports only from their lazy routes and from "Início"`
    ),
    ...js.fullZodModules.map(
      (module) =>
        `${js.url} loads the full zod module ${module}: import "zod/mini" in the files the login loads`
    ),
  ]
  if (js.gzipBytes > budgetGzip) {
    problems.push(
      `${js.url} initial JS is ${kB(js.gzipBytes)} gzip, over the ${kB(budgetGzip)} budget (files: ${js.files.join(", ")})`
    )
  }
  return problems
}

function kB(bytes: number): string {
  return `${(bytes / 1000).toFixed(1)} kB`
}

/**
 * Vite plugin: measures each guest route after bundling, prints the size
 * and fails the build on a shell, scanner, label, receipt, card charge, report
 * or full zod module or a blown budget.
 *
 * @example plugins: [react(), loginBundleBudget()]
 */
export function loginBundleBudget(
  budgetGzip = LOGIN_INITIAL_JS_BUDGET_GZIP
): Plugin {
  return {
    name: "login-bundle-budget",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter(
        (output) => output.type === "chunk"
      )
      const reports = Object.entries(GUEST_ROUTE_MODULES).map(([url, module]) =>
        initialJsOf(chunks, url, module)
      )
      for (const js of reports) {
        this.info(
          `${js.url} initial JS: ${kB(js.gzipBytes)} gzip of ${kB(budgetGzip)} budget, ${js.files.length} files`
        )
      }
      const problems = reports.flatMap((js) => budgetProblems(js, budgetGzip))
      if (problems.length > 0) this.error(problems.join("\n"))
    },
  }
}
