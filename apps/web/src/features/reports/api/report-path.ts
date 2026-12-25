type ReportParam = string | null | undefined

/**
 * A report's path with only the parameters that have a value: `null` for
 * the store means every store the person reaches.
 *
 * @example reportPath("/reports/fiado", { store_id: "s-1", cursor: null }) // "/reports/fiado?store_id=s-1"
 */
export function reportPath(
  path: string,
  params: Readonly<Record<string, ReportParam>>
): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params))
    if (value) query.set(name, value)
  const search = query.toString()
  return search ? `${path}?${search}` : path
}
