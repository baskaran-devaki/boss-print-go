
import { describe, expect, it } from "vitest";

import {
  bindingCharge,
  bindingPaperCount,
  calculatePrice,
  calculateProgressivePrice,
  coilSizeForPages,
  pricingSchema,
  quoteSchema,
  progressiveQuoteSchema,
  printPricingSlabSchema,
  requireAdminAccess,
  type Pricing,
  type PrintPricingSlab,
} from "./pricing";

// Legacy pricing test data
const printout: Pricing = {
  id: "p",
  service: "printout",
  paper_size: "A4",
  color_mode: "bw",
  standard_rate: 3,
  bulk_rate: 2,
  bulk_threshold: 50,
  available: true,
};

const cheap: Pricing = {
  ...printout,
  standard_rate: 1,
  bulk_rate: 0.75,
};

// Progressive pricing test data
// These rates are illustrative test values only.
const progressiveSlabs: PrintPricingSlab[] = [
  {
    service: "printout",
    paper_size: "A4",
    color_mode: "bw",
    print_sides: "single",
    min_pages: 1,
    max_pages: 20,
    rate: 1.00,
    available: true,
  },
  {
    service: "printout",
    paper_size: "A4",
    color_mode: "bw",
    print_sides: "single",
    min_pages: 21,
    max_pages: 50,
    rate: 0.90,
    available: true,
  },
  {
    service: "printout",
    paper_size: "A4",
    color_mode: "bw",
    print_sides: "single",
    min_pages: 51,
    max_pages: 100,
    rate: 0.80,
    available: true,
  },
  {
    service: "printout",
    paper_size: "A4",
    color_mode: "bw",
    print_sides: "single",
    min_pages: 101,
    max_pages: null,
    rate: 0.70,
    available: true,
  },
];

describe("service pricing", () => {
  it("allows admin pricing management only after a true server role result", () => {
    expect(() => requireAdminAccess(true)).not.toThrow();

    for (const result of [
      false,
      null,
      undefined,
      "admin",
      "true",
      1,
    ]) {
      expect(() => requireAdminAccess(result)).toThrow(
        "Admin access required",
      );
    }
  });

  it("charges Printout â‚¹3 at 49 sides", () => {
    expect(calculatePrice(printout, 49, 1)).toEqual({
      sides: 49,
      rate: 3,
      amount: 147,
    });
  });

  it("charges Printout â‚¹2 from exactly 50 sides", () => {
    expect(calculatePrice(printout, 10, 5)).toEqual({
      sides: 50,
      rate: 2,
      amount: 100,
    });
  });

  it("retains fractional rupees", () => {
    expect(calculatePrice(cheap, 51, 1).amount).toBe(38.25);
  });

  it("uses admin-edited threshold and rates", () => {
    expect(
      calculatePrice(
        {
          ...printout,
          bulk_threshold: 20,
          bulk_rate: 0.5,
        },
        10,
        2,
      ).amount,
    ).toBe(10);
  });

  it("rejects unavailable services", () => {
    expect(() =>
      calculatePrice(
        { ...printout, available: false },
        50,
        1,
      ),
    ).toThrow("unavailable");
  });

  it("accepts only the PRINTOUT service", () => {
    expect(
      pricingSchema.safeParse({
        ...printout,
        service: "printout",
      }).success,
    ).toBe(true);

    expect(
      pricingSchema.safeParse({
        ...printout,
        service: "xerox",
      }).success,
    ).toBe(false);

    expect(
      quoteSchema.safeParse({
        service: "xerox",
        paperSize: "A4",
        colorMode: "bw",
        pages: 25,
        copies: 2,
      }).success,
    ).toBe(false);
  });

  it("validates rates and thresholds", () => {
    expect(
      pricingSchema.safeParse({
        ...printout,
        standard_rate: -1,
      }).success,
    ).toBe(false);

    expect(
      pricingSchema.safeParse({
        ...printout,
        bulk_threshold: 0,
      }).success,
    ).toBe(false);
  });

  it("validates automatic page and copies values on checkout", () => {
    const input = {
      service: "printout",
      paperSize: "A4",
      colorMode: "bw",
      pages: 25,
      copies: 2,
    };

    expect(quoteSchema.parse(input).copies).toBe(2);

    expect(
      quoteSchema.safeParse({
        ...input,
        copies: 0,
      }).success,
    ).toBe(false);

    expect(
      quoteSchema.safeParse({
        ...input,
        pages: 1.5,
      }).success,
    ).toBe(false);

    expect(
      quoteSchema.parse({
        ...input,
        amount: 0,
      }),
    ).not.toHaveProperty("amount");
  });
});

describe("spiral binding ranges", () => {
  it("prices 230 double-sided pages using the 115-paper range", () => {
    const paperRanges = [
      { min_pages: 101, max_pages: 115, price: 90 },
      { min_pages: 116, max_pages: 250, price: 150 },
    ];

    expect(bindingPaperCount(230, "double")).toBe(115);

    expect(
      bindingCharge(paperRanges, 230, 1, "double")?.amount,
    ).toBe(90);

    expect(
      bindingCharge(paperRanges, 230, 1, "single")?.amount,
    ).toBe(150);
  });

  it("rounds odd double-sided page counts up to a whole paper", () => {
    expect(bindingPaperCount(231, "double")).toBe(116);
    expect(bindingPaperCount(1, "double")).toBe(1);
  });

  it("charges the paper-range price per set without reducing printing sides", () => {
    expect(
      bindingCharge(
        [{ min_pages: 101, max_pages: 115, price: 90 }],
        230,
        3,
        "double",
      )?.amount,
    ).toBe(270);

    expect(calculatePrice(printout, 230, 3)).toEqual({
      sides: 690,
      rate: 2,
      amount: 1380,
    });
  });

  const ranges = [
    { min_pages: 1, max_pages: 50, price: 50 },
    { min_pages: 51, max_pages: 75, price: 60 },
  ];

  it("charges â‚¹50 for 1â€“50 pages", () => {
    expect(bindingCharge(ranges, 1, 1)?.amount).toBe(50);
    expect(bindingCharge(ranges, 50, 1)?.amount).toBe(50);
  });

  it("charges â‚¹60 for 51â€“75 pages", () => {
    expect(bindingCharge(ranges, 51, 1)?.amount).toBe(60);
  });

  it("charges one binding per copy", () => {
    expect(bindingCharge(ranges, 60, 3)?.amount).toBe(180);
  });

  it("has no price outside configured ranges", () => {
    expect(bindingCharge(ranges, 76, 1)).toBeNull();
  });

  it("allows up to 270 physical sheets and rejects 271 or more", () => {
    const limitRange = [
      { min_pages: 1, max_pages: 270, price: 230 },
    ];

    expect(bindingCharge(limitRange, 270, 1, "single")?.amount).toBe(230);
    expect(bindingCharge(limitRange, 540, 1, "double")?.amount).toBe(230);

    expect(bindingPaperCount(542, "double")).toBe(271);
    expect(bindingCharge(limitRange, 271, 1, "single")).toBeNull();
    expect(bindingCharge(limitRange, 542, 1, "double")).toBeNull();
  });
  it("suggests coil sizes from the page count", () => {
    expect(coilSizeForPages(1)).toBe("8 mm");
    expect(coilSizeForPages(50)).toBe("10 mm");
    expect(coilSizeForPages(75)).toBe("12 mm");
    expect(coilSizeForPages(440)).toBe("50 mm");
    expect(coilSizeForPages(441)).toBe("50 mm+");
  });
});

describe("progressive print pricing", () => {
  it("calculates each slab progressively instead of applying one flat rate", () => {
    const result = calculateProgressivePrice(
      progressiveSlabs,
      200,
      1,
    );

    expect(result.sides).toBe(200);
    expect(result.amount).toBe(157);

    expect(
      result.breakdown.map((line) => line.amount),
    ).toEqual([20, 27, 40, 70]);
  });

  it("calculates printed pages using pages multiplied by copies", () => {
    const result = calculateProgressivePrice(
      progressiveSlabs,
      25,
      2,
    );

    expect(result.sides).toBe(50);
    expect(result.amount).toBe(47);

    expect(
      result.breakdown.map((line) => line.quantity),
    ).toEqual([20, 30]);
  });

  it("handles exact slab boundaries", () => {
    expect(
      calculateProgressivePrice(progressiveSlabs, 20, 1).amount,
    ).toBe(20);

    expect(
      calculateProgressivePrice(progressiveSlabs, 21, 1).amount,
    ).toBe(20.90);

    expect(
      calculateProgressivePrice(progressiveSlabs, 50, 1).amount,
    ).toBe(47);

    expect(
      calculateProgressivePrice(progressiveSlabs, 51, 1).amount,
    ).toBe(47.80);
  });

  it("rejects a gap between pricing slabs", () => {
    const incomplete = [
      progressiveSlabs[0]!,
      progressiveSlabs[2]!,
    ];

    expect(() =>
      calculateProgressivePrice(incomplete, 60, 1),
    ).toThrow(/gap or overlap/i);
  });

  it("rejects overlapping pricing slabs", () => {
    const overlapping = [
      {
        ...progressiveSlabs[0]!,
        max_pages: 30,
      },
      {
        ...progressiveSlabs[1]!,
        min_pages: 20,
        max_pages: null,
      },
    ];

    expect(() =>
      calculateProgressivePrice(overlapping, 40, 1),
    ).toThrow(/gap or overlap/i);
  });

  it("rejects pricing without a final open-ended range when quantity exceeds coverage", () => {
    expect(() =>
      calculateProgressivePrice(
        progressiveSlabs.slice(0, 3),
        150,
        1,
      ),
    ).toThrow(/not configured/i);
  });

  it("rejects unavailable slabs", () => {
    const unavailable = progressiveSlabs.map((slab) => ({
      ...slab,
      available: false,
    }));

    expect(() =>
      calculateProgressivePrice(unavailable, 10, 1),
    ).toThrow(/unavailable/i);
  });

  it("keeps single-side and double-side prices independent", () => {
    const single = progressiveSlabs;

    const double = progressiveSlabs.map((slab) => ({
      ...slab,
      print_sides: "double" as const,
      rate: slab.rate * 2,
    }));

    expect(
      calculateProgressivePrice(single, 20, 1).amount,
    ).toBe(20);

    expect(
      calculateProgressivePrice(double, 20, 1).amount,
    ).toBe(40);
  });

  it("supports A5 in the new pricing schema", () => {
    expect(
      progressiveQuoteSchema.safeParse({
        service: "printout",
        paperSize: "A5",
        colorMode: "bw",
        printSides: "single",
        pages: 10,
        copies: 1,
      }).success,
    ).toBe(true);
  });

  it("rejects invalid slab ranges and rates", () => {
    const validSlab = {
      paper_size: "A4",
      color_mode: "bw",
      print_sides: "single",
      min_pages: 1,
      max_pages: 20,
      rate: 1,
    };

    expect(
      printPricingSlabSchema.safeParse({
        ...validSlab,
        max_pages: 0,
      }).success,
    ).toBe(false);

    expect(
      printPricingSlabSchema.safeParse({
        ...validSlab,
        rate: 0,
      }).success,
    ).toBe(false);
  });

  it("rejects zero pages and zero copies", () => {
    expect(() =>
      calculateProgressivePrice(progressiveSlabs, 0, 1),
    ).toThrow(/invalid/i);

    expect(() =>
      calculateProgressivePrice(progressiveSlabs, 10, 0),
    ).toThrow(/invalid/i);
  });
});
