import { z } from "zod";

export const priceCheckSchema = z.object({
  barcode: z.string().trim().min(1, "Digite o código de barras"),
});

export type PriceCheckFormData = z.infer<typeof priceCheckSchema>;
