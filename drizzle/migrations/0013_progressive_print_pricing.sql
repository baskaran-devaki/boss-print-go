
-- BOSS PrintGo: Progressive Slab Pricing with Category Activation
-- Migration: 0013
-- Safe rollout: all 16 categories start inactive.
-- Legacy service_pricing and quote_print remain unchanged.

BEGIN;

-- 1. Pricing categories: 4 paper sizes x 2 colour modes x 2 sides.
CREATE TABLE public.print_pricing_categories (
    service text NOT NULL DEFAULT 'printout'
        CHECK (service = 'printout'),
    paper_size text NOT NULL
        CHECK (paper_size IN ('A4', 'A5', 'A3', 'Legal')),
    color_mode text NOT NULL
        CHECK (color_mode IN ('bw', 'color')),
    print_sides text NOT NULL
        CHECK (print_sides IN ('single', 'double')),
    active boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (service, paper_size, color_mode, print_sides)
);

-- Create all 16 categories as inactive.
INSERT INTO public.print_pricing_categories
    (service, paper_size, color_mode, print_sides)
SELECT
    'printout',
    p.paper_size,
    c.color_mode,
    s.print_sides
FROM
    (VALUES ('A4'), ('A5'), ('A3'), ('Legal')) AS p(paper_size)
CROSS JOIN
    (VALUES ('bw'), ('color')) AS c(color_mode)
CROSS JOIN
    (VALUES ('single'), ('double')) AS s(print_sides);

ALTER TABLE public.print_pricing_categories ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.print_pricing_categories TO authenticated;
GRANT ALL ON public.print_pricing_categories TO service_role;

CREATE POLICY "Admins read print pricing categories"
ON public.print_pricing_categories
FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER print_pricing_categories_touch_updated_at
BEFORE UPDATE ON public.print_pricing_categories
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at();


-- 2. Progressive slabs.
CREATE TABLE public.print_pricing_slabs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    service text NOT NULL DEFAULT 'printout'
        CHECK (service = 'printout'),

    paper_size text NOT NULL
        CHECK (paper_size IN ('A4', 'A5', 'A3', 'Legal')),

    color_mode text NOT NULL
        CHECK (color_mode IN ('bw', 'color')),

    print_sides text NOT NULL
        CHECK (print_sides IN ('single', 'double')),

    min_pages integer NOT NULL
        CHECK (min_pages >= 1 AND min_pages <= 1000000000),

    max_pages integer
        CHECK (
            max_pages IS NULL OR
            (max_pages >= min_pages AND max_pages <= 1000000000)
        ),

    rate numeric(10,2) NOT NULL
        CHECK (rate > 0),

    available boolean NOT NULL DEFAULT true,

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT print_pricing_slab_category_fk
        FOREIGN KEY (service, paper_size, color_mode, print_sides)
        REFERENCES public.print_pricing_categories
            (service, paper_size, color_mode, print_sides)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT
);

CREATE INDEX print_pricing_slabs_category_idx
ON public.print_pricing_slabs
    (service, paper_size, color_mode, print_sides, min_pages);

ALTER TABLE public.print_pricing_slabs ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.print_pricing_slabs TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.print_pricing_slabs TO authenticated;
GRANT ALL ON public.print_pricing_slabs TO service_role;

CREATE POLICY "Admins manage progressive print slabs"
ON public.print_pricing_slabs
FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'admin'))
WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER print_pricing_slabs_touch_updated_at
BEFORE UPDATE ON public.print_pricing_slabs
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at();


-- 3. Prevent overlapping slabs.
-- Category fields cannot be changed after a slab is created.
CREATE OR REPLACE FUNCTION public.prevent_print_pricing_slab_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_category_key text;
BEGIN
    IF TG_OP = 'UPDATE' AND (
        NEW.service IS DISTINCT FROM OLD.service OR
        NEW.paper_size IS DISTINCT FROM OLD.paper_size OR
        NEW.color_mode IS DISTINCT FROM OLD.color_mode OR
        NEW.print_sides IS DISTINCT FROM OLD.print_sides
    ) THEN
        RAISE EXCEPTION
            'To change a slab category, delete it and create a new slab.';
    END IF;

    v_category_key :=
        NEW.service || ':' || NEW.paper_size || ':' ||
        NEW.color_mode || ':' || NEW.print_sides;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(v_category_key, 0)
    );

    IF EXISTS (
        SELECT 1
        FROM public.print_pricing_slabs p
        WHERE p.service = NEW.service
          AND p.paper_size = NEW.paper_size
          AND p.color_mode = NEW.color_mode
          AND p.print_sides = NEW.print_sides
          AND p.id IS DISTINCT FROM NEW.id
          AND int8range(
                p.min_pages::bigint,
                COALESCE(p.max_pages::bigint, 1000000001),
                '[]'
              )
              &&
              int8range(
                NEW.min_pages::bigint,
                COALESCE(NEW.max_pages::bigint, 1000000001),
                '[]'
              )
    ) THEN
        RAISE EXCEPTION
            'This page range overlaps an existing pricing slab.';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER print_pricing_slab_overlap_check
BEFORE INSERT OR UPDATE ON public.print_pricing_slabs
FOR EACH ROW
EXECUTE FUNCTION public.prevent_print_pricing_slab_overlap();


-- 4. Any slab change automatically deactivates its category.
-- Admin must validate and activate the category again.
CREATE OR REPLACE FUNCTION public.deactivate_changed_print_pricing_category()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_service text;
    v_paper_size text;
    v_color_mode text;
    v_print_sides text;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_service := OLD.service;
        v_paper_size := OLD.paper_size;
        v_color_mode := OLD.color_mode;
        v_print_sides := OLD.print_sides;
    ELSE
        v_service := NEW.service;
        v_paper_size := NEW.paper_size;
        v_color_mode := NEW.color_mode;
        v_print_sides := NEW.print_sides;
    END IF;

    UPDATE public.print_pricing_categories
    SET active = false
    WHERE service = v_service
      AND paper_size = v_paper_size
      AND color_mode = v_color_mode
      AND print_sides = v_print_sides;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER print_pricing_slab_deactivate_category
AFTER INSERT OR UPDATE OR DELETE
ON public.print_pricing_slabs
FOR EACH ROW
EXECUTE FUNCTION public.deactivate_changed_print_pricing_category();


-- 5. Admin-only category activation.
-- Activation requires continuous coverage from page 1 to infinity.
CREATE OR REPLACE FUNCTION public.set_print_pricing_category_active(
    _service text,
    _paper_size text,
    _color_mode text,
    _print_sides text,
    _active boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_valid boolean;
BEGIN
    IF auth.uid() IS NULL
       OR NOT public.has_role(auth.uid(), 'admin')
    THEN
        RAISE EXCEPTION 'Admin access required.';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            _service || ':' || _paper_size || ':' ||
            _color_mode || ':' || _print_sides,
            0
        )
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.print_pricing_categories c
        WHERE c.service = _service
          AND c.paper_size = _paper_size
          AND c.color_mode = _color_mode
          AND c.print_sides = _print_sides
    ) THEN
        RAISE EXCEPTION 'Pricing category not found.';
    END IF;

    IF _active THEN
        WITH ordered AS (
            SELECT
                min_pages,
                max_pages,
                row_number() OVER (ORDER BY min_pages) AS rn,
                count(*) OVER () AS total_rows,
                lag(max_pages) OVER (ORDER BY min_pages) AS previous_max
            FROM public.print_pricing_slabs
            WHERE service = _service
              AND paper_size = _paper_size
              AND color_mode = _color_mode
              AND print_sides = _print_sides
              AND available = true
        ),
        invalid_ranges AS (
            SELECT 1
            FROM ordered
            WHERE
                (rn = 1 AND min_pages <> 1)
                OR
                (rn > 1 AND (
                    previous_max IS NULL
                    OR min_pages::bigint <> previous_max::bigint + 1
                ))
                OR
                (max_pages IS NULL AND rn <> total_rows)
        )
        SELECT
            EXISTS (
                SELECT 1 FROM ordered WHERE max_pages IS NULL
            )
            AND NOT EXISTS (
                SELECT 1 FROM invalid_ranges
            )
        INTO v_valid;

        IF NOT COALESCE(v_valid, false) THEN
            RAISE EXCEPTION
                'Cannot activate. Slabs must cover pages from 1 continuously, ending with an open-ended slab.';
        END IF;
    END IF;

    UPDATE public.print_pricing_categories
    SET active = _active
    WHERE service = _service
      AND paper_size = _paper_size
      AND color_mode = _color_mode
      AND print_sides = _print_sides;

    RETURN _active;
END;
$$;

REVOKE ALL ON FUNCTION public.set_print_pricing_category_active(
    text, text, text, text, boolean
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.set_print_pricing_category_active(
    text, text, text, text, boolean
) TO authenticated, service_role;


-- 6. Customer-facing slab list.
-- Only active categories and available slabs are returned.
CREATE OR REPLACE FUNCTION public.customer_print_pricing_slabs()
RETURNS TABLE (
    id uuid,
    service text,
    paper_size text,
    color_mode text,
    print_sides text,
    min_pages integer,
    max_pages integer,
    rate numeric,
    available boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        p.id,
        p.service,
        p.paper_size,
        p.color_mode,
        p.print_sides,
        p.min_pages,
        p.max_pages,
        p.rate,
        p.available
    FROM public.print_pricing_slabs p
    INNER JOIN public.print_pricing_categories c
        ON c.service = p.service
       AND c.paper_size = p.paper_size
       AND c.color_mode = p.color_mode
       AND c.print_sides = p.print_sides
    WHERE c.active = true
      AND p.available = true
    ORDER BY
        p.paper_size,
        p.color_mode,
        p.print_sides,
        p.min_pages;
$$;

REVOKE ALL ON FUNCTION public.customer_print_pricing_slabs()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.customer_print_pricing_slabs()
TO anon, authenticated, service_role;


-- 7. Secure server-side progressive quote.
-- Printed quantity = pages x copies.
-- Each slab quantity uses that slab's own rate.
CREATE OR REPLACE FUNCTION public.quote_print_progressive(
    _service text,
    _paper_size text,
    _color_mode text,
    _print_sides text,
    _pages integer,
    _copies integer
)
RETURNS TABLE (
    total_sides bigint,
    total_amount numeric,
    slab_breakdown jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    s record;
    v_total_pages bigint;
    v_expected_min bigint := 1;
    v_quantity bigint;
    v_amount numeric := 0;
    v_slab_amount numeric;
    v_breakdown jsonb := '[]'::jsonb;
    v_covered boolean := false;
    v_active boolean;
BEGIN
    IF _service IS DISTINCT FROM 'printout'
       OR _paper_size NOT IN ('A4', 'A5', 'A3', 'Legal')
       OR _color_mode NOT IN ('bw', 'color')
       OR _print_sides NOT IN ('single', 'double')
       OR _pages IS NULL OR _copies IS NULL
       OR _pages < 1 OR _copies < 1
       OR _pages > 100000 OR _copies > 10000
    THEN
        RAISE EXCEPTION 'Invalid print options or page count.';
    END IF;

    SELECT c.active
    INTO v_active
    FROM public.print_pricing_categories c
    WHERE c.service = _service
      AND c.paper_size = _paper_size
      AND c.color_mode = _color_mode
      AND c.print_sides = _print_sides;

    IF NOT COALESCE(v_active, false) THEN
        RAISE EXCEPTION
            'Pricing is not available for this print option. Please contact the shop.';
    END IF;

    v_total_pages := _pages::bigint * _copies::bigint;

    FOR s IN
        SELECT p.min_pages, p.max_pages, p.rate
        FROM public.print_pricing_slabs p
        WHERE p.service = _service
          AND p.paper_size = _paper_size
          AND p.color_mode = _color_mode
          AND p.print_sides = _print_sides
          AND p.available = true
        ORDER BY p.min_pages
    LOOP
        IF s.min_pages::bigint <> v_expected_min THEN
            RAISE EXCEPTION
                'Pricing slabs are incomplete. Please contact the shop.';
        END IF;

        v_quantity :=
            LEAST(
                v_total_pages,
                COALESCE(s.max_pages::bigint, v_total_pages)
            ) - s.min_pages::bigint + 1;

        IF v_quantity > 0 THEN
            v_slab_amount := round(v_quantity * s.rate, 2);
            v_amount := v_amount + v_slab_amount;

            v_breakdown := v_breakdown || jsonb_build_array(
                jsonb_build_object(
                    'min_pages', s.min_pages,
                    'max_pages', s.max_pages,
                    'quantity', v_quantity,
                    'rate', s.rate,
                    'amount', v_slab_amount
                )
            );
        END IF;

        IF s.max_pages IS NULL THEN
            v_covered := true;
            EXIT;
        END IF;

        v_expected_min := s.max_pages::bigint + 1;

        IF v_total_pages <= s.max_pages THEN
            v_covered := true;
            EXIT;
        END IF;
    END LOOP;

    IF NOT v_covered THEN
        RAISE EXCEPTION
            'Pricing is not configured for this page quantity.';
    END IF;

    RETURN QUERY
    SELECT
        v_total_pages,
        round(v_amount, 2),
        v_breakdown;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_print_progressive(
    text, text, text, text, integer, integer
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.quote_print_progressive(
    text, text, text, text, integer, integer
) TO anon, authenticated, service_role;

COMMIT;
