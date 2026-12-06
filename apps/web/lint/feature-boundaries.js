// oxlint JS plugin: a feature never imports another feature (CLAUDE.md
// "Import rules"). Generic on purpose: new features are covered without any
// per-feature config, so the rule can't be forgotten.
import path from "node:path"

import { definePlugin, defineRule } from "@oxlint/plugins"

const FEATURES_SEGMENT = `${path.sep}src${path.sep}features${path.sep}`

/**
 * Feature folder name for an absolute path, or null when outside src/features.
 *
 * @example featureOf("/app/src/features/products/api/get-products.ts") // "products"
 * @param {string} absolutePath
 * @returns {string | null}
 */
export function featureOf(absolutePath) {
  const index = absolutePath.indexOf(FEATURES_SEGMENT)
  if (index === -1) return null
  const rest = absolutePath.slice(index + FEATURES_SEGMENT.length)
  return rest.split(path.sep)[0] || null
}

/**
 * Absolute path an import specifier points to, or null for packages.
 *
 * @example resolveSpecifier("/app/src/features/a/x.ts", "@/lib/utils") // "/app/src/lib/utils"
 * @param {string} importer absolute path of the importing file
 * @param {string} specifier the import string
 * @returns {string | null}
 */
export function resolveSpecifier(importer, specifier) {
  if (specifier.startsWith("."))
    return path.resolve(path.dirname(importer), specifier)
  if (!specifier.startsWith("@/")) return null
  const srcIndex = importer.indexOf(`${path.sep}src${path.sep}`)
  if (srcIndex === -1) return null
  return path.join(importer.slice(0, srcIndex + 4), specifier.slice(2))
}

/**
 * Message when `specifier` in `importer` crosses into another feature, else null.
 *
 * @example crossFeatureViolation("/a/src/features/sales/x.ts", "@/features/products/y") // "…"
 * @param {string} importer
 * @param {string} specifier
 * @returns {string | null}
 */
export function crossFeatureViolation(importer, specifier) {
  const ownFeature = featureOf(importer)
  if (ownFeature === null) return null
  const target = resolveSpecifier(importer, specifier)
  if (target === null) return null
  const targetsFeaturesRoot = target.endsWith(
    `${path.sep}src${path.sep}features`
  )
  const targetFeature = featureOf(target)
  if (
    !targetsFeaturesRoot &&
    (targetFeature === null || targetFeature === ownFeature)
  )
    return null
  return `feature "${ownFeature}" imports "${specifier}" from feature "${targetFeature ?? "(features root)"}". Features never import each other: compose them in app/routes and pass data via props.`
}

/**
 * The import string of a module-referencing node, if it is a static literal.
 *
 * @example specifierOf(importDeclarationNode) // "@/features/products/api/get-products"
 * @param {{ source?: unknown }} node
 * @returns {string | null}
 */
function specifierOf(node) {
  const source = node.source
  if (typeof source !== "object" || source === null || !("value" in source))
    return null
  return typeof source.value === "string" ? source.value : null
}

const noCrossFeatureImports = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow imports between features" },
  },
  create(context) {
    /** @param {import("@oxlint/plugins").ESTree.Node & { source?: unknown }} node */
    const check = (node) => {
      const specifier = specifierOf(node)
      if (specifier === null) return
      const message = crossFeatureViolation(context.filename, specifier)
      if (message) context.report({ node, message })
    }
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    }
  },
})

export default definePlugin({
  meta: { name: "feature-boundaries" },
  rules: { "no-cross-feature-imports": noCrossFeatureImports },
})
