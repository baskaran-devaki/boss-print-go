import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Pencil, Plus, Save, Trash2, X, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  deleteSlab,
  getAdminPricingCategories,
  getAdminSlabs,
  saveSlab,
  setPricingCategoryActive,
} from "@/lib/pricing.functions";
import {
  printPricingSlabSchema,
  type PrintPricingSlab,
} from "@/lib/pricing";
import { useLang } from "@/lib/i18n";

type SlabDraft = {
  service: "printout";
  paper_size: "A4" | "A5" | "A3" | "Legal";
  color_mode: "bw" | "color";
  print_sides: "single" | "double";
  min_pages: number;
  max_pages: number | null;
  rate: number;
  available: boolean;
};

const sizes = ["A4", "A5", "A3", "Legal"] as const;
const colors = ["bw", "color"] as const;
const sides = ["single", "double"] as const;

const blankSlab = (
  paper_size: SlabDraft["paper_size"],
  color_mode: SlabDraft["color_mode"],
  print_sides: SlabDraft["print_sides"],
  min_pages = 1,
): SlabDraft => ({
  service: "printout",
  paper_size,
  color_mode,
  print_sides,
  min_pages,
  max_pages: min_pages + 49,
  rate: 0,
  available: true,
});

export function AdminPricing() {
  const { t } = useLang();
  const client = useQueryClient();

  const fetchCategories = useServerFn(getAdminPricingCategories);
  const fetchSlabs = useServerFn(getAdminSlabs);
  const save = useServerFn(saveSlab);
  const remove = useServerFn(deleteSlab);
  const setActive = useServerFn(setPricingCategoryActive);

  const categoriesQuery = useQuery({
    queryKey: ["admin-pricing-categories"],
    queryFn: () => fetchCategories(),
  });

  const slabsQuery = useQuery({
    queryKey: ["admin-print-pricing-slabs"],
    queryFn: () => fetchSlabs(),
  });

  const [paperSize, setPaperSize] =
    useState<SlabDraft["paper_size"]>("A4");
  const [colorMode, setColorMode] =
    useState<SlabDraft["color_mode"]>("bw");
  const [printSides, setPrintSides] =
    useState<SlabDraft["print_sides"]>("single");

  const [editing, setEditing] = useState<
    { id?: string; slab: SlabDraft } | null
  >(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const categories = categoriesQuery.data ?? [];
  const allSlabs = slabsQuery.data ?? [];

  const category = categories.find(
    (item) =>
      item.paper_size === paperSize &&
      item.color_mode === colorMode &&
      item.print_sides === printSides,
  );

  const rows = allSlabs.filter(
    (item) =>
      item.paper_size === paperSize &&
      item.color_mode === colorMode &&
      item.print_sides === printSides,
  );

  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["admin-pricing-categories"] }),
      client.invalidateQueries({ queryKey: ["admin-print-pricing-slabs"] }),
      client.invalidateQueries({ queryKey: ["customer-print-pricing-slabs"] }),
      client.invalidateQueries({ queryKey: ["customer-pricing"] }),
    ]);
  }

  function updateField<K extends keyof SlabDraft>(
    key: K,
    value: SlabDraft[K],
  ) {
    setEditing((current) =>
      current
        ? { ...current, slab: { ...current.slab, [key]: value } }
        : null,
    );
  }

  function addSlab() {
    setError("");
    setNotice("");

    const last = rows[rows.length - 1];

    if (last?.max_pages === null) {
      setError("An Unlimited slab already exists. Edit or delete it first.");
      return;
    }

    const nextMin = last ? last.max_pages + 1 : 1;

    setEditing({
      slab: blankSlab(paperSize, colorMode, printSides, nextMin),
    });
  }

  function editSlab(row: (typeof allSlabs)[number]) {
    setEditing({
      id: row.id,
      slab: {
        service: "printout",
        paper_size: row.paper_size as SlabDraft["paper_size"],
        color_mode: row.color_mode as SlabDraft["color_mode"],
        print_sides: row.print_sides as SlabDraft["print_sides"],
        min_pages: row.min_pages,
        max_pages: row.max_pages,
        rate: Number(row.rate),
        available: row.available,
      },
    });
    setError("");
    setNotice("");
  }

  async function saveForm() {
    if (!editing) return;

    const parsed = printPricingSlabSchema.safeParse(editing.slab);

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the slab details.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await save({
        data: {
          id: editing.id,
          slab: parsed.data,
        },
      });

      setEditing(null);
      await refresh();
      setNotice("Pricing slab saved successfully. Activate the category after completing all slabs.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save pricing slab.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteRow() {
    if (!removing) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await remove({ data: { id: removing } });
      setRemoving(null);
      await refresh();
      setNotice("Pricing slab deleted. The category must be activated again after completing its slabs.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete pricing slab.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleCategory(active: boolean) {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      await setActive({
        data: {
          service: "printout",
          paper_size: paperSize,
          color_mode: colorMode,
          print_sides: printSides,
          active,
        },
      });

      await refresh();
      setNotice(active ? "Pricing category activated." : "Pricing category deactivated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update category status.");
    } finally {
      setBusy(false);
    }
  }

  const loading = categoriesQuery.isPending || slabsQuery.isPending;
  const loadError = categoriesQuery.error || slabsQuery.error;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">
            Progressive Print Pricing
          </h2>
          <p className="text-sm text-muted-foreground">
            Configure independent page slabs for every print option.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loading || busy}
          onClick={() => void refresh()}
        >
          <RefreshCw className="mr-2 h-4 w-4" />
          Refresh
        </Button>
      </div>

      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading pricing categories and slabs...
        </p>
      )}

      {loadError && (
        <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          {loadError.message}
          <p className="mt-1 text-xs">
            Check whether migration 0013 has been applied to the database.
          </p>
        </div>
      )}

      {(error || notice) && (
        <p
          role={error ? "alert" : "status"}
          className={`rounded-lg border p-3 text-sm ${
            error
              ? "border-destructive/40 text-destructive"
              : "border-border text-primary"
          }`}
        >
          {error || notice}
        </p>
      )}

      <div className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-3">
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Paper Size</span>
          <select
            className="input-pg"
            value={paperSize}
            disabled={busy || !!editing}
            onChange={(event) =>
              setPaperSize(event.target.value as SlabDraft["paper_size"])
            }
          >
            {sizes.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Print Side</span>
          <select
            className="input-pg"
            value={printSides}
            disabled={busy || !!editing}
            onChange={(event) =>
              setPrintSides(event.target.value as SlabDraft["print_sides"])
            }
          >
            <option value="single">Single Side</option>
            <option value="double">Double Side</option>
          </select>
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Colour Mode</span>
          <select
            className="input-pg"
            value={colorMode}
            disabled={busy || !!editing}
            onChange={(event) =>
              setColorMode(event.target.value as SlabDraft["color_mode"])
            }
          >
            <option value="bw">Black &amp; White</option>
            <option value="color">Colour</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
        <div>
          <p className="font-semibold">
            {paperSize} · {printSides === "single" ? "Single Side" : "Double Side"} ·{" "}
            {colorMode === "bw" ? "Black & White" : "Colour"}
          </p>
          <p className="text-xs text-muted-foreground">
            {rows.length} slab(s) configured
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-sm font-medium">
            {category?.active ? "Active" : "Inactive"}
          </span>
          <Switch
            checked={category?.active ?? false}
            disabled={!category || busy || !!editing || rows.length === 0}
            onCheckedChange={(checked) => void toggleCategory(checked)}
            aria-label="Activate pricing category"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">Progressive Slabs</h3>
        <Button
          type="button"
          onClick={addSlab}
          disabled={loading || busy || !!editing || !category}
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Slab
        </Button>
      </div>

      {editing && (
        <form
          className="space-y-4 rounded-xl border border-primary/30 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void saveForm();
          }}
        >
          <h3 className="font-semibold">
            {editing.id ? "Edit Pricing Slab" : "Add Pricing Slab"}
          </h3>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">
              <span>From Pages</span>
              <input
                className="input-pg"
                type="number"
                min={1}
                step={1}
                required
                value={Number.isNaN(editing.slab.min_pages) ? "" : editing.slab.min_pages}
                onChange={(event) => updateField("min_pages", event.target.valueAsNumber)}
              />
            </label>

            <label className="space-y-1 text-sm">
              <span>To Pages</span>
              <input
                className="input-pg"
                type="number"
                min={editing.slab.min_pages}
                step={1}
                disabled={editing.slab.max_pages === null}
                value={
                  editing.slab.max_pages === null
                    ? ""
                    : Number.isNaN(editing.slab.max_pages)
                      ? ""
                      : editing.slab.max_pages
                }
                placeholder="Unlimited"
                onChange={(event) =>
                  updateField("max_pages", event.target.value === "" ? null : event.target.valueAsNumber)
                }
              />
            </label>

            <label className="space-y-1 text-sm">
              <span>Rate per Printed Page ()</span>
              <input
                className="input-pg"
                type="number"
                min={0.01}
                max={100000}
                step={0.01}
                required
                value={editing.slab.rate || ""}
                onChange={(event) => updateField("rate", event.target.valueAsNumber)}
              />
            </label>

            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={editing.slab.max_pages === null}
                  onCheckedChange={(checked) =>
                    updateField(
                      "max_pages",
                      checked ? null : editing.slab.min_pages + 49,
                    )
                  }
                />
                Unlimited
              </label>
            </div>
          </div>

          <label className="flex items-center gap-3 text-sm">
            <Switch
              checked={editing.slab.available}
              onCheckedChange={(checked) => updateField("available", checked)}
            />
            Slab Available
          </label>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              <Save className="mr-2 h-4 w-4" />
              Save Slab
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setError("");
              }}
            >
              <X className="mr-2 h-4 w-4" />
              Cancel
            </Button>
          </div>
        </form>
      )}

      {removing && (
        <div className="space-y-3 rounded-xl border border-destructive/40 p-4" role="alertdialog">
          <p className="text-sm">
            Delete this pricing slab? The category will need to be activated again after fixing its slab ranges.
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" disabled={busy} onClick={() => void deleteRow()}>
              <Trash2 className="mr-2 h-4 w-4" />
              Confirm Delete
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setRemoving(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {rows.length === 0 && !loading && (
        <div className="rounded-xl border border-dashed border-border p-6 text-center">
          <p className="font-medium">No slabs configured</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Add the first slab starting from page 1.
          </p>
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[650px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                <th className="px-3 py-3">From Pages</th>
                <th className="px-3 py-3">To Pages</th>
                <th className="px-3 py-3">Rate / Page</th>
                <th className="px-3 py-3">Availability</th>
                <th className="px-3 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-3 font-medium">{row.min_pages}</td>
                  <td className="px-3 py-3">
                    {row.max_pages === null ? "Unlimited" : row.max_pages}
                  </td>
                  <td className="px-3 py-3">{Number(row.rate).toFixed(2)}</td>
                  <td className="px-3 py-3">
                    <span className={row.available ? "text-primary" : "text-muted-foreground"}>
                      {row.available ? "Available" : "Unavailable"}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={busy || !!editing}
                        aria-label={`Edit slab starting at ${row.min_pages}`}
                        onClick={() => editSlab(row)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={busy || !!editing}
                        aria-label={`Delete slab starting at ${row.min_pages}`}
                        onClick={() => {
                          setRemoving(row.id);
                          setError("");
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Each slab charges only for the printed pages within its range.
        Printed page quantity = pages × copies. Category activation requires
        continuous available slabs starting from page 1.
      </p>
    </section>
  );
}