// Stands in for jsPDF's optional modules (html2canvas, dompurify, canvg) in
// the build (`vite.config.ts` aliases them here). jsPDF imports them
// dynamically only for `doc.html()` and SVG images, which the labels never
// use; bundled, they were three more chunks (~110 kB gzip) the service
// worker precached on every phone.

function unused(): never {
  throw new Error(
    "jsPDF's HTML/SVG rendering is not bundled: draw with lib/label-pdf.ts instead"
  )
}

export default unused
export const Canvg = { from: unused, fromString: unused }
