import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import { logoErrorMessage, logoFileProblem, MAX_LOGO_BYTES } from "./logo-file"

const problemOf = (size: number) => logoFileProblem({ type: "image/png", size })

describe("logoFileProblem", () => {
  it.each(["image/jpeg", "image/png", ""])(
    "takes %j up to exactly 2 MB",
    (type) => {
      expect(logoFileProblem({ type, size: MAX_LOGO_BYTES })).toBeNull()
    }
  )

  it.each(["image/webp", "image/svg+xml", "image/heic", "application/pdf"])(
    "refuses %s",
    (type) => {
      expect(logoFileProblem({ type, size: 10 })).toBe(
        "A logo precisa ser JPG ou PNG. Escolha outra imagem."
      )
    }
  )

  it("says how big a file over the limit is, never as 2,0", () => {
    expect(problemOf(MAX_LOGO_BYTES + 1)).toBe(
      "A imagem tem 2,1 MB e o limite é 2 MB. Escolha uma menor."
    )
    expect(problemOf(3.4 * 1024 * 1024)).toMatch(/tem 3,4 MB/)
  })

  it("refuses an empty file", () => {
    expect(logoFileProblem({ type: "image/png", size: 0 })).toMatch(/vazio/)
  })
})

describe("logoErrorMessage", () => {
  it.each([
    [413, "logo is invalid: expected 1 to 2097152 bytes", /passa de 2 MB/],
    [415, "expected a JPEG or PNG image", /precisa ser JPG ou PNG/],
    [422, "logo is invalid: unreadable image/png header", /Não deu para ler/],
    [403, "missing permission: settings.manage", /não pode mais alterar/],
  ])("words a %i", (status, detail, words) => {
    const message = logoErrorMessage(new ApiError(status, detail, null))

    expect(message).toMatch(words)
    expect(message).not.toContain(detail)
  })

  it("leaves a lost connection to the shared words", () => {
    const message = logoErrorMessage(
      new NetworkError("/company/logo", new Error("offline"))
    )

    expect(message).toMatch(/conexão/i)
  })
})
