
import { z } from "zod";

// Legacy pricing schema — retained for compatibility.
export const pricingSchema = z.object({
  service: z.enum(["printout"]),
  paper_size: z.enum(["A4", "A3", "Legal"]),
  color_mode: z.enum(["bw", "color"]),
  standard_rate: z.number().positive().max(100000).multipleOf(0.01),
  bulk_rate: z.number().positive().max(100000).multipleOf(0.01),
  bulk_threshold: z.number().int().min(1).max(1000000),
  available: z.boolean(),
});

export type PricingInput = z.infer<typeof pricingSchema>;

export function requireAdminAccess(isAdmin: unknown) {
  if (isAdmin !== true) throw new Error("Admin access required");
}

export type Pricing = Omit<
  PricingInput,
  "service" | "paper_size" | "color_mode"
> & {
  id: string;
  service: string;
  paper_size: string;
  color_mode: string;
};

// Legacy checkout schema — retained for compatibility.
export const quoteSchema = z.object({
  service: z.enum(["printout"]),
  paperSize: z.enum(["A4", "A3", "Legal"]),
  colorMode: z.enum(["bw", "color"]),
  pages: z.number().int().min(1).max(100000),
  copies: z.number().int().min(1).max(10000),
});

// New pricing category definitions.
export const printPaperSizeSchema = z.enum(["A4", "A5", "A3", "Legal"]);
export const printColorModeSchema = z.enum(["bw", "color"]);
export const printSidesSchema = z.enum(["single", "double"]);

export const progressiveQuoteSchema = z.object({
  service: z.literal("printout"),
  paperSize: printPaperSizeSchema,
  colorMode: printColorModeSchema,
  printSides: printSidesSchema,
  pages: z.number().int().min(1).max(100000),
  copies: z.number().int().min(1).max(10000),
});

export type ProgressiveQuoteInput = z.infer<
  typeof progressiveQuoteSchema
>;

export const printPricingSlabSchema = z.object({
  id: z.string().uuid().optional(),
  service: z.literal("printout").default("printout"),
  paper_size: printPaperSizeSchema,
  color_mode: printColorModeSchema,
  print_sides: printSidesSchema,
  min_pages: z.number().int().min(1).max(1000000000),
  max_pages: z.number().int().min(1).max(1000000000).nullable(),
  rate: z.number().positive().max(100000).multipleOf(0.01),
  available: z.boolean().default(true),
}).refine(
  (slab) =>
    slab.max_pages === null || slab.max_pages >= slab.min_pages,
  {
    message: "To pages must be greater than or equal to From pages",
    path: ["max_pages"],
  },
);

export type PrintPricingSlab = z.infer<
  typeof printPricingSlabSchema
>;

export type ProgressiveSlabLine = {
  min_pages: number;
  max_pages: number | null;
  quantity: number;
  rate: number;
  amount: number;
};

export type ProgressivePriceResult = {
  sides: number;
  amount: number;
  breakdown: ProgressiveSlabLine[];
};

/**
 * Calculate progressive slab pricing.
 * Quantity is printed pages = pages × copies.
 * Each slab charges only for the pages inside that slab.
 */
export function calculateProgressivePrice(
  slabs: PrintPricingSlab[],
  pages: number,
  copies: number,
): ProgressivePriceResult {
  if (
    !Number.isSafeInteger(pages) ||
    pages < 1 ||
    !Number.isSafeInteger(copies) ||
    copies < 1
  ) {
    throw new Error("Invalid pages or copies");
  }

  const totalPages = pages * copies;

  if (!Number.isSafeInteger(totalPages)) {
    throw new Error("Printed page quantity is too large");
  }

  const activeSlabs = slabs
    .filter((slab) => slab.available)
    .map((slab) => printPricingSlabSchema.parse(slab))
    .sort((a, b) => a.min_pages - b.min_pages);

  if (activeSlabs.length === 0) {
    throw new Error("Pricing unavailable");
  }

  let expectedMin = 1;
  let remaining = totalPages;
  let amountInPaise = 0;

  const breakdown: ProgressiveSlabLine[] = [];

  for (const slab of activeSlabs) {
    if (slab.min_pages !== expectedMin) {
      throw new Error("Pricing slabs contain a gap or overlap");
    }

    const slabMax =
      slab.max_pages === null
        ? totalPages
        : Math.min(slab.max_pages, totalPages);

    const quantity = Math.max(
      0,
      slabMax - slab.min_pages + 1,
    );

    if (quantity > 0) {
      const ratePaise = Math.round(slab.rate * 100);
      const slabAmountPaise = quantity * ratePaise;

      amountInPaise += slabAmountPaise;
      remaining -= quantity;

      breakdown.push({
        min_pages: slab.min_pages,
        max_pages: slab.max_pages,
        quantity,
        rate: ratePaise / 100,
        amount: slabAmountPaise / 100,
      });
    }

    if (remaining === 0) {
      return {
        sides: totalPages,
        amount: amountInPaise / 100,
        breakdown,
      };
    }

    if (slab.max_pages === null) {
      throw new Error("Invalid open-ended pricing slab");
    }

    expectedMin = slab.max_pages + 1;
  }

  throw new Error("Pricing is not configured for this quantity");
}

// Legacy calculation — retained until the migration is fully integrated.
export function calculatePrice(
  pricing: Pricing,
  pages: number,
  copies: number,
) {
  if (!pricing.available) throw new Error("Service unavailable");

  if (
    !Number.isSafeInteger(pages) ||
    pages < 0 ||
    !Number.isSafeInteger(copies) ||
    copies < 1
  ) {
    throw new Error("Invalid pages or copies");
  }

  const sides = pages * copies;
  const rate =
    sides >= pricing.bulk_threshold
      ? pricing.bulk_rate
      : pricing.standard_rate;

  return {
    sides,
    rate,
    amount: Math.round(sides * Math.round(rate * 100)) / 100,
  };
}

// Existing spiral binding validation.
export const bindingRangeSchema = z.object({
  min_pages: z.number().int().min(1).max(100000),
  max_pages: z.number().int().min(1).max(100000),
  price: z.number().min(0).max(100000).multipleOf(0.01),
}).refine(
  (r) => r.max_pages >= r.min_pages,
  {
    message: "To paper must be greater than or equal to From paper",
    path: ["max_pages"],
  },
);

export type BindingRange = z.infer<typeof bindingRangeSchema>;

/** Standard spiral coil sizes by sheet capacity (admin display only). */
const COIL_SIZES: [maxSheets: number, label: string][] = [
  [40, "8 mm"],
  [65, "10 mm"],
  [90, "12 mm"],
  [115, "14 mm"],
  [135, "16 mm"],
  [160, "19 mm"],
  [195, "22 mm"],
  [230, "25 mm"],
  [260, "28 mm"],
  [290, "32 mm"],
  [330, "38 mm"],
  [390, "45 mm"],
  [440, "50 mm"],
];

/** Suggested spiral coil size for a physical paper count. */
export function coilSizeForPages(pages: number) {
  return COIL_SIZES.find(([max]) => pages <= max)?.[1] ?? "50 mm+";
}

export function bindingPaperCount(
  pages: number,
  printSides: "single" | "double",
) {
  return printSides === "double" ? Math.ceil(pages / 2) : pages;
}

/** One binding per set, priced by physical sheets. */
export function bindingCharge(
  ranges: BindingRange[],
  pages: number,
  copies: number,
  printSides: "single" | "double" = "single",
) {
  const papers = bindingPaperCount(pages, printSides);

  const range = [...ranges]
    .sort((a, b) => a.min_pages - b.min_pages)
    .find(
      (r) => papers >= r.min_pages && papers <= r.max_pages,
    );

  if (!range) return null;

  return {
    perSet: range.price,
    amount: (Math.round(range.price * 100) * copies) / 100,
  };
}
